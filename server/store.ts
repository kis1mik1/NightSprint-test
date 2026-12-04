import type { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { makePasswordHash, matchesPassword } from '../shared/passwords.js'
import {
  cars,
  lookup,
  track,
  profileSelection,
  knownTrackIds,
  type Profile,
  type Selection,
  type Standing
} from '../shared/catalog.js'

import { isDifficulty, sectors, type TimingEvent } from '../shared/course.js'

export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000
/** Запас на сетевую задержку: клиентское время не может сильно превышать время, прошедшее на сервере. */
const TIME_TOLERANCE_MS = 2000
const MAX_RUN_AGE_MS = 6 * 3600 * 1000

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

type Row = Record<string, unknown>
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Серверное хранилище профилей, сессий и подтверждённых заездов. */
export class Store {
  constructor(
    private readonly db: DatabaseSync,
    private readonly clock = Date.now
  ) {}

  private credentials(name: unknown, password: unknown): { name: string; login: string; password: string } {
    if (typeof name !== 'string' || typeof password !== 'string')
      throw new HttpError(400, 'Введите логин и пароль.')
    const clean = name.normalize('NFKC').trim()
    if (!clean || clean.length > 40 || !password || password.length > 256)
      throw new HttpError(400, 'Проверьте логин и пароль.')
    return { name: clean, login: clean.toLowerCase(), password }
  }

  async register(name: unknown, password: unknown): Promise<{ id: number; profile: Profile }> {
    const c = this.credentials(name, password)
    if (this.db.prepare('SELECT 1 FROM profiles WHERE login=?').get(c.login))
      throw new HttpError(409, 'Этот логин уже занят.')
    if (c.password.length < 8) throw new HttpError(400, 'Для нового профиля нужен пароль от 8 символов.')
    const { salt, hash } = await makePasswordHash(c.password)
    try {
      this.db
        .prepare('INSERT INTO profiles(login,name,salt,hash,car,paint) VALUES(?,?,?,?,?,?)')
        .run(c.login, c.name, salt, hash, cars[0].id, cars[0].paints[0].id)
    } catch (e) {
      if (/UNIQUE/i.test(String((e as Error).message))) throw new HttpError(409, 'Этот логин уже занят.')
      throw e
    }
    const row = this.db.prepare('SELECT id,name,car,paint FROM profiles WHERE login=?').get(c.login) as Row
    return {
      id: Number(row.id),
      profile: { name: String(row.name), ...profileSelection(String(row.car), String(row.paint)) }
    }
  }

  async login(name: unknown, password: unknown): Promise<{ id: number; profile: Profile }> {
    const c = this.credentials(name, password)
    const row = this.db.prepare('SELECT * FROM profiles WHERE login=?').get(c.login) as Row | undefined
    // Хэш считается и для несуществующего логина, чтобы по времени ответа нельзя было угадать логины.
    const valid = await matchesPassword(
      c.password,
      row?.salt as Uint8Array | undefined,
      row?.hash as Uint8Array | undefined
    )
    if (!row || !valid) throw new HttpError(401, 'Неверный логин или пароль.')
    return {
      id: Number(row.id),
      profile: { name: String(row.name), ...profileSelection(String(row.car), String(row.paint)) }
    }
  }

  createSession(player: number): string {
    const now = Date.now()
    this.db.prepare('DELETE FROM sessions WHERE expires<?').run(now)
    const token = randomBytes(32).toString('base64url')
    this.db
      .prepare('INSERT INTO sessions(token_hash,player,expires) VALUES(?,?,?)')
      .run(sha256(token), player, now + SESSION_TTL_MS)
    return token
  }

  playerByToken(token: string): number | undefined {
    const row = this.db
      .prepare('SELECT player FROM sessions WHERE token_hash=? AND expires>?')
      .get(sha256(token), Date.now()) as Row | undefined
    return row ? Number(row.player) : undefined
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token))
  }

  profile(player: number): Profile {
    const row = this.db.prepare('SELECT name,car,paint FROM profiles WHERE id=?').get(player) as
      | Row
      | undefined
    if (!row) throw new HttpError(401, 'Войдите в профиль.')
    return { name: String(row.name), ...profileSelection(String(row.car), String(row.paint)) }
  }

  select(player: number, body: unknown): Profile {
    const s = body as Partial<Selection> | null
    if (!s || typeof s.car !== 'string' || typeof s.paint !== 'string')
      throw new HttpError(400, 'Неизвестная машина или раскраска.')
    try {
      lookup({ car: s.car, paint: s.paint })
    } catch (e) {
      throw new HttpError(400, (e as Error).message)
    }
    this.db.prepare('UPDATE profiles SET car=?,paint=? WHERE id=?').run(s.car, s.paint, player)
    return this.profile(player)
  }

  startRun(player: number, difficulty: unknown, route: unknown): string {
    if (!isDifficulty(difficulty) || route !== track.id) throw new HttpError(400, 'Неизвестный класс заезда.')
    const car = this.profile(player).car,
      id = randomUUID()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('INSERT INTO runs(id,player,car,track,started) VALUES(?,?,?,?,?)')
        .run(id, player, car, track.id, this.clock())
      this.db.prepare('INSERT INTO race_timing(run,difficulty) VALUES(?,?)').run(id, difficulty)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    return id
  }

  private run(player: number, id: string) {
    const row = this.db
      .prepare('SELECT r.*,t.* FROM runs r JOIN race_timing t ON t.run=r.id WHERE r.id=? AND r.player=?')
      .get(id, player)
    if (!row) throw new HttpError(404, 'Заезд не найден.')
    return row
  }

  timing(player: number, id: string, event: Partial<TimingEvent> | null) {
    const r = this.run(player, id),
      now = this.clock(),
      ms = event?.ms
    if (
      r.finished ||
      now - Number(r.started) > MAX_RUN_AGE_MS ||
      typeof ms !== 'number' ||
      !Number.isSafeInteger(ms)
    )
      throw new HttpError(400, 'Недействительная отметка заезда.')
    if (event?.kind === 'begin' && ms === 0) {
      if (r.beginning !== null) return
      this.db.prepare('UPDATE race_timing SET beginning=? WHERE run=?').run(now, id)
      return
    }
    if (ms < Number(r.last_ms)) throw new HttpError(400, 'Недействительная отметка заезда.')
    if (r.beginning === null) throw new HttpError(400, 'Заезд ещё не начат.')
    const active = Number(r.paused ?? now) - Number(r.beginning) - Number(r.pause_total)
    if (Math.abs(active - ms) > TIME_TOLERANCE_MS + active * 0.04)
      throw new HttpError(400, 'Время заезда расходится с серверным.')
    if (event?.kind === 'pause' && r.paused === null) {
      this.db.prepare('UPDATE race_timing SET paused=?,last_ms=? WHERE run=?').run(now, ms, id)
      return
    }
    if (event?.kind === 'resume' && r.paused !== null) {
      this.db
        .prepare('UPDATE race_timing SET pause_total=pause_total+?-paused,paused=NULL,last_ms=? WHERE run=?')
        .run(now, ms, id)
      return
    }
    const index = Number(r.sector),
      gate = sectors[index]
    if (
      event?.kind !== 'sector' ||
      r.paused !== null ||
      !gate ||
      event.index !== index ||
      !Number.isFinite(event.x) ||
      !Number.isFinite(event.z) ||
      Math.hypot(Number(event.x) - gate.x, Number(event.z) - gate.z) > 37
    )
      throw new HttpError(400, 'Последовательность участка не подтверждена.')
    // Both cars share a 326 km/h limiter even on nitro. Allow a small collision/measurement margin.
    const metres = gate.s - (sectors[index - 1]?.s ?? 0)
    if (ms - Number(r.sector_ms) < (metres / 96) * 1000 - 180 || ms < (gate.s / 96) * 1000)
      throw new HttpError(400, 'Скорость прохождения участка не подтверждена.')
    this.db
      .prepare('UPDATE race_timing SET sector=sector+1,sector_ms=?,last_ms=? WHERE run=?')
      .run(ms, ms, id)
  }

  finishRun(player: number, id: string, time: unknown) {
    const r = this.run(player, id)
    if (
      typeof time !== 'number' ||
      !Number.isSafeInteger(time) ||
      Number(r.sector) !== sectors.length ||
      r.paused !== null ||
      time !== r.sector_ms
    )
      throw new HttpError(400, 'Финиш не подтверждён.')
    if (!r.finished) {
      if (this.clock() - Number(r.started) > MAX_RUN_AGE_MS) throw new HttpError(400, 'Заезд просрочен.')
      this.db.exec('BEGIN IMMEDIATE')
      try {
        this.db
          .prepare('INSERT INTO results(id,player,car,track,time,date) VALUES(?,?,?,?,?,?)')
          .run(id, player, r.car, r.track, time, new Date(this.clock()).toISOString())
        this.db.prepare('INSERT INTO verified VALUES(?,?)').run(id, r.difficulty)
        this.db.prepare('UPDATE runs SET finished=1 WHERE id=?').run(id)
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    }
    const results = this.db
      .prepare(
        `WITH bests AS (SELECT player,MIN(time) best FROM results r JOIN verified v ON v.result=r.id
      WHERE track=? AND difficulty=? GROUP BY player) SELECT best,1+(SELECT COUNT(*) FROM bests b WHERE b.best<m.best) place FROM bests m WHERE player=?`
      )
      .get(r.track, r.difficulty, player)!
    return { best: Number(results.best), place: Number(results.place) }
  }

  standings(trackId: string = track.id, difficulty: unknown = 'medium'): Standing[] {
    if (!knownTrackIds.includes(trackId) || !isDifficulty(difficulty))
      throw new HttpError(400, 'Неизвестная таблица.')
    return this.db
      .prepare(
        `WITH attempts AS (
      SELECT r.*, ROW_NUMBER() OVER (PARTITION BY player ORDER BY time,date,id) n FROM results r
      JOIN verified v ON v.result=r.id WHERE track=? AND difficulty=?
    ) SELECT r.id,p.name player,r.car,r.track,r.time,r.date FROM attempts r JOIN profiles p ON p.id=r.player
      WHERE n=1 ORDER BY r.time,r.date,r.id`
      )
      .all(trackId, difficulty) as unknown as Standing[]
  }
}
