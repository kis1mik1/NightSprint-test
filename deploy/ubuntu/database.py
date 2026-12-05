"""Private operator tool: consistent backups, restore, and trusted legacy imports."""
import argparse
import os
import sqlite3
import tempfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

os.umask(0o077)

def read(path):
    return sqlite3.connect(path.resolve(strict=True).as_uri() + '?mode=ro', uri=True)

def check(db):
    if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)] or db.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError('SQLite integrity check failed')

def snapshot(source, folder):
    folder.mkdir(parents=True, exist_ok=True)
    tag = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    final = folder / (source.stem + '-' + tag + '.sqlite')
    fd, temp = tempfile.mkstemp(dir=folder)
    os.close(fd)
    try:
        with closing(read(source)) as src, closing(sqlite3.connect(temp)) as dst:
            src.backup(dst)
            check(dst)
        os.replace(temp, final)
    finally:
        Path(temp).unlink(missing_ok=True)
    return final

def archive_import(source, target):
    matched = {}
    counts = dict(new=0, conflicts=0, archived=0, skipped_results=0)
    with closing(read(source)) as src, closing(sqlite3.connect(target)) as dst:
        src.row_factory = sqlite3.Row
        dst.execute('PRAGMA foreign_keys=ON')
        dst.execute('BEGIN IMMEDIATE')
        for p in src.execute('SELECT * FROM profiles'):
            existing = dst.execute('SELECT id,salt,hash FROM profiles WHERE login=?', (p['login'],)).fetchone()
            if existing:
                if existing[1:] != (p['salt'], p['hash']):
                    counts['conflicts'] += 1
                    continue
                matched[p['id']] = existing[0]
            else:
                cur = dst.execute('INSERT INTO profiles(login,name,salt,hash,car,paint) VALUES(?,?,?,?,?,?)',
                                  tuple(p[k] for k in ('login','name','salt','hash','car','paint')))
                counts['new'] += 1
                matched[p['id']] = cur.lastrowid
        for r in src.execute('SELECT * FROM results'):
            if r['player'] not in matched:
                counts['skipped_results'] += 1
                continue
            cur = dst.execute('INSERT INTO results(id,player,car,track,time,date) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',
                              (r['id'], matched[r['player']], r['car'], r['track'], r['time'], r['date']))
            counts['archived'] += cur.rowcount
            counts['skipped_results'] += 1-cur.rowcount
        check(dst)
        dst.commit()
    print(counts)

if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('action', choices=['backup','restore','import'])
    args.add_argument('database', type=Path)
    args.add_argument('directory', type=Path)
    args.add_argument('source', type=Path, nargs='?')
    args.add_argument('--keep',type=int)
    cfg = args.parse_args()
    if cfg.action != 'backup' and (not cfg.source or cfg.source.resolve()==cfg.database.resolve()):
        args.error('A distinct source database is required')
    if cfg.keep is not None and (cfg.keep<1 or cfg.action!='backup'):
        args.error('--keep requires backup and a positive retention')
    if cfg.database.exists():
        print('Backup',snapshot(cfg.database,cfg.directory))
    elif cfg.action!='restore':
        args.error('The target database must already exist')
    if cfg.action=='import':
        clean=snapshot(cfg.source,cfg.directory)
        archive_import(clean,cfg.database)
    elif cfg.action=='restore':
        with closing(read(cfg.source)) as src, closing(sqlite3.connect(cfg.database)) as dst:
            check(src)
            src.backup(dst)
            check(dst)
    elif cfg.keep:
        copies=sorted(cfg.directory.glob(cfg.database.stem+'-????????T????????????Z.sqlite'),reverse=True)
        for old in copies[cfg.keep:]:
            old.unlink()
