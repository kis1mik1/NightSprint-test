import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** Открывает единую базу SQLite и создаёт таблицы, если их ещё нет. */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;

    CREATE TABLE IF NOT EXISTS profiles(
      id INTEGER PRIMARY KEY,
      login TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      salt BLOB NOT NULL,
      hash BLOB NOT NULL,
      car TEXT NOT NULL,
      paint TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS results(
      id TEXT PRIMARY KEY,
      player INTEGER NOT NULL REFERENCES profiles(id),
      car TEXT NOT NULL,
      track TEXT NOT NULL,
      time INTEGER NOT NULL CHECK(time>0),
      date TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS track_times ON results(track,time);

    -- Сессии входа: в базе хранится только SHA-256 токена, сам токен знает клиент.
    CREATE TABLE IF NOT EXISTS sessions(
      token_hash TEXT PRIMARY KEY,
      player INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );

    -- Начатые заезды: сервер сам знает, когда заезд стартовал и кому принадлежит.
    CREATE TABLE IF NOT EXISTS runs(
      id TEXT PRIMARY KEY,
      player INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      car TEXT NOT NULL,
      track TEXT NOT NULL,
      started INTEGER NOT NULL,
      finished INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS runs_player ON runs(player);

    CREATE TABLE IF NOT EXISTS race_timing(
      run TEXT PRIMARY KEY REFERENCES runs(id), difficulty TEXT NOT NULL,
      beginning INTEGER, paused INTEGER, pause_total INTEGER NOT NULL DEFAULT 0,
      sector INTEGER NOT NULL DEFAULT 0, sector_ms INTEGER NOT NULL DEFAULT 0, last_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS verified(
      result TEXT PRIMARY KEY REFERENCES results(id),difficulty TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS verified_class ON verified(difficulty,result);
  `)
  return db
}
