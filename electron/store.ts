import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { makePasswordHash, matchesPassword } from '../shared/passwords.js'
import { cars, lookup, profileSelection, track, knownTrackIds, type Selection } from '../shared/catalog.js'

import { isDifficulty, type Difficulty } from '../shared/course.js'
export class InvalidCredentials extends Error {}

export class Store {
  private db: DatabaseSync
  private user?: number
  private run?: { id: string; car: string; difficulty: Difficulty }
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS profiles(id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL, car TEXT NOT NULL, paint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS results(id TEXT PRIMARY KEY, player INTEGER NOT NULL REFERENCES profiles(id), car TEXT NOT NULL, track TEXT NOT NULL, time INTEGER NOT NULL CHECK(time>0), date TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS track_times ON results(track,time);
      CREATE TABLE IF NOT EXISTS local_class(result TEXT PRIMARY KEY REFERENCES results(id),difficulty TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pending_finish(result TEXT PRIMARY KEY REFERENCES results(id), remote TEXT UNIQUE NOT NULL);`)
  }
  hasProfile(name: string) {
    return (
      typeof name === 'string' &&
      !!this.db
        .prepare('SELECT 1 FROM profiles WHERE login=?')
        .get(name.normalize('NFKC').trim().toLowerCase())
    )
  }
  async cacheProfile(profile: { name: string } & Selection, password: string) {
    const login = profile.name.normalize('NFKC').trim().toLowerCase()
    const { salt, hash } = await makePasswordHash(password)
    this.db
      .prepare(
        'INSERT INTO profiles(login,name,salt,hash,car,paint) VALUES(?,?,?,?,?,?) ON CONFLICT(login) DO UPDATE SET salt=excluded.salt,hash=excluded.hash,car=excluded.car,paint=excluded.paint'
      )
      .run(login, profile.name, salt, hash, profile.car, profile.paint)
    this.user = Number(this.db.prepare('SELECT id FROM profiles WHERE login=?').get(login)!.id)
    this.run = undefined
  }
  async auth(register: boolean, name: string, password: string) {
    if (typeof name !== 'string' || typeof password !== 'string') throw Error('Введите логин и пароль.')
    name = name.normalize('NFKC').trim()
    if (!name || name.length > 40 || !password || password.length > 256)
      throw Error('Проверьте логин и пароль.')
    const login = name.toLowerCase()
    let row = this.db.prepare('SELECT * FROM profiles WHERE login=?').get(login)
    if (register) {
      if (row) throw Error('Этот логин уже занят.')
      if (password.length < 8) throw Error('Для нового профиля нужен пароль от 8 символов.')
      const { salt, hash } = await makePasswordHash(password)
      this.db
        .prepare('INSERT INTO profiles(login,name,salt,hash,car,paint) VALUES(?,?,?,?,?,?)')
        .run(login, name, salt, hash, cars[0].id, cars[0].paints[0].id)
      row = this.db.prepare('SELECT * FROM profiles WHERE login=?').get(login)
    } else {
      const valid = await matchesPassword(
        password,
        row?.salt as Uint8Array | undefined,
        row?.hash as Uint8Array | undefined
      )
      if (!row || !valid) throw new InvalidCredentials('Неверный логин или пароль.')
    }
    this.user = Number(row!.id)
    this.run = undefined
    return { name: row!.name, ...profileSelection(String(row!.car), String(row!.paint)) }
  }
  logout() {
    this.user = undefined
    this.run = undefined
  }
  private player() {
    if (!this.user) throw Error('Войдите в профиль.')
    return this.user
  }
  select(p: Selection) {
    lookup(p)
    this.db.prepare('UPDATE profiles SET car=?,paint=? WHERE id=?').run(p.car, p.paint, this.player())
  }
  start(difficulty: Difficulty = 'medium') {
    if (!isDifficulty(difficulty)) throw Error('Неизвестная сложность.')
    const row = this.db.prepare('SELECT car,paint FROM profiles WHERE id=?').get(this.player())!
    this.run = { id: randomUUID(), difficulty, car: profileSelection(String(row.car), String(row.paint)).car }
    return this.run.id
  }
  finish(id: string, time: number, crossedFinish: boolean, remote?: string) {
    const player = this.player()
    if (
      id !== this.run?.id ||
      !this.run ||
      crossedFinish !== true ||
      !Number.isSafeInteger(time) ||
      time <= 0
    )
      throw Error('Заезд не завершён.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const inserted = this.db
        .prepare('INSERT INTO results VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
        .run(id, player, this.run.car, track.id, time, new Date().toISOString())
      if (inserted.changes && remote) {
        this.db.prepare('INSERT INTO pending_finish(result,remote) VALUES(?,?)').run(id, remote)
      }
      this.db.prepare('INSERT OR IGNORE INTO local_class VALUES(?,?)').run(id, this.run.difficulty)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    const { best, place } = this.db
      .prepare(
        'WITH times AS (SELECT player,MIN(time) best FROM results r JOIN local_class c ON c.result=r.id WHERE track=? AND difficulty=? GROUP BY player) SELECT best,1+(SELECT COUNT(*) FROM times WHERE best<t.best) place FROM times t WHERE player=?'
      )
      .get(track.id, this.run.difficulty, player)!
    return { best: Number(best), place: Number(place) }
  }
  pendingFinishes() {
    return this.db
      .prepare(
        'SELECT p.remote,r.time FROM pending_finish p JOIN results r ON r.id=p.result WHERE r.player=? ORDER BY r.date'
      )
      .all(this.player()) as { remote: string; time: number }[]
  }
  clearPending(remote: string) {
    this.db
      .prepare(
        'DELETE FROM pending_finish WHERE remote=? AND result IN (SELECT id FROM results WHERE player=?)'
      )
      .run(remote, this.player())
  }
  standings(trackId: string = track.id, difficulty: string = 'medium') {
    this.player()
    if (!knownTrackIds.includes(trackId)) throw Error('Неизвестная трасса.')
    return this.db
      .prepare(
        `WITH attempts AS (
    SELECT r.*, ROW_NUMBER() OVER (PARTITION BY player ORDER BY time,date,id) n FROM results r LEFT JOIN local_class c ON c.result=r.id WHERE track=? AND (c.difficulty=? OR (c.difficulty IS NULL AND ?))
  ) SELECT r.id,p.name player,r.car,r.track,r.time,r.date FROM attempts r JOIN profiles p ON p.id=r.player
    WHERE n=1 ORDER BY r.time,r.date,r.id`
      )
      .all(trackId, difficulty, Number(trackId !== track.id || difficulty === 'archive'))
  }
}
