import type { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cars, lookup, track, coastalV2, coastalV1, town04, downtown, testTrack, type Profile, type Selection, type Standing } from '../electron/catalog.js'

const derive = promisify(scrypt) as (password: string, salt: Uint8Array, keylen: number) => Promise<Buffer>

export const SESSION_TTL_MS = 7 * 24 * 3600 * 1000
/** Запас на сетевую задержку: клиентское время не может сильно превышать время, прошедшее на сервере. */
const TIME_TOLERANCE_MS = 2000
const MAX_RUN_AGE_MS = 6 * 3600 * 1000
const KNOWN_TRACKS: string[] = [track.id, coastalV2.id, coastalV1.id, town04.id, downtown.id, testTrack.id]

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

type Row = Record<string, unknown>
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** Весь SQL проекта: сервер — единственный, кто ходит в базу. */
export class Store {
  constructor(private readonly db: DatabaseSync) {}

  private credentials(name: unknown, password: unknown): { name: string; login: string; password: string } {
    if (typeof name !== 'string' || typeof password !== 'string') throw new HttpError(400, 'Введите логин и пароль.')
    const clean = name.normalize('NFKC').trim()
    if (!clean || clean.length > 40 || !password || password.length > 256) throw new HttpError(400, 'Проверьте логин и пароль.')
    return { name: clean, login: clean.toLowerCase(), password }
  }

  async register(name: unknown, password: unknown): Promise<{ id: number; profile: Profile }> {
    const c = this.credentials(name, password)
    if (this.db.prepare('SELECT 1 FROM profiles WHERE login=?').get(c.login)) throw new HttpError(409, 'Этот логин уже занят.')
    if (c.password.length < 8) throw new HttpError(400, 'Для нового профиля нужен пароль от 8 символов.')
    const salt = randomBytes(16), hash = await derive(c.password, salt, 64)
    try {
      this.db.prepare('INSERT INTO profiles(login,name,salt,hash,car,paint) VALUES(?,?,?,?,?,?)')
        .run(c.login, c.name, salt, hash, cars[0].id, cars[0].paints[0].id)
    } catch (e) {
      if (/UNIQUE/i.test(String((e as Error).message))) throw new HttpError(409, 'Этот логин уже занят.')
      throw e
    }
    const row = this.db.prepare('SELECT id,name,car,paint FROM profiles WHERE login=?').get(c.login) as Row
    return { id: Number(row.id), profile: { name: String(row.name), car: String(row.car), paint: String(row.paint) } }
  }

  async login(name: unknown, password: unknown): Promise<{ id: number; profile: Profile }> {
    const c = this.credentials(name, password)
    const row = this.db.prepare('SELECT * FROM profiles WHERE login=?').get(c.login) as Row | undefined
    // Хэш считается и для несуществующего логина, чтобы по времени ответа нельзя было угадать логины.
    const hash = await derive(c.password, (row?.salt as Uint8Array | undefined) ?? Buffer.alloc(16), 64)
    if (!row || !timingSafeEqual(hash, row.hash as Uint8Array)) throw new HttpError(401, 'Неверный логин или пароль.')
    return { id: Number(row.id), profile: { name: String(row.name), car: String(row.car), paint: String(row.paint) } }
  }

  createSession(player: number): string {
    const now = Date.now()
    this.db.prepare('DELETE FROM sessions WHERE expires<?').run(now)
    const token = randomBytes(32).toString('base64url')
    this.db.prepare('INSERT INTO sessions(token_hash,player,expires) VALUES(?,?,?)').run(sha256(token), player, now + SESSION_TTL_MS)
    return token
  }

  playerByToken(token: string): number | undefined {
    const row = this.db.prepare('SELECT player FROM sessions WHERE token_hash=? AND expires>?').get(sha256(token), Date.now()) as Row | undefined
    return row ? Number(row.player) : undefined
  }

  deleteSession(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token))
  }

  profile(player: number): Profile {
    const row = this.db.prepare('SELECT name,car,paint FROM profiles WHERE id=?').get(player) as Row | undefined
    if (!row) throw new HttpError(401, 'Войдите в профиль.')
    return { name: String(row.name), car: String(row.car), paint: String(row.paint) }
  }

  select(player: number, body: unknown): Profile {
    const s = body as Partial<Selection> | null
    if (!s || typeof s.car !== 'string' || typeof s.paint !== 'string') throw new HttpError(400, 'Неизвестная машина или раскраска.')
    try { lookup({ car: s.car, paint: s.paint }) } catch (e) { throw new HttpError(400, (e as Error).message) }
    this.db.prepare('UPDATE profiles SET car=?,paint=? WHERE id=?').run(s.car, s.paint, player)
    return this.profile(player)
  }

  startRun(player: number): string {
    const row = this.db.prepare('SELECT car FROM profiles WHERE id=?').get(player) as Row | undefined
    if (!row) throw new HttpError(401, 'Войдите в профиль.')
    const id = randomUUID()
    this.db.prepare('INSERT INTO runs(id,player,car,track,started) VALUES(?,?,?,?,?)').run(id, player, String(row.car), track.id, Date.now())
    return id
  }

  finishRun(player: number, runId: string, time: unknown, gates: unknown): { best: number; place: number } {
    const run = this.db.prepare('SELECT * FROM runs WHERE id=? AND player=?').get(runId, player) as Row | undefined
    if (!run || gates !== track.checkpoints || typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0)
      throw new HttpError(400, 'Заезд не завершён.')
    const elapsed = Date.now() - Number(run.started)
    if (!run.finished && (time > elapsed + TIME_TOLERANCE_MS || elapsed > MAX_RUN_AGE_MS))
      throw new HttpError(400, 'Заезд не засчитан: время не сходится.')

    this.db.exec('BEGIN IMMEDIATE')
    try {
      // Повторная отправка того же заезда не создаёт вторую запись.
      if (!run.finished) {
        this.db.prepare('INSERT INTO results(id,player,car,track,time,date) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
          .run(runId, player, String(run.car), String(run.track), time, new Date().toISOString())
        this.db.prepare('UPDATE runs SET finished=1 WHERE id=?').run(runId)
      }
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }

    const trackId = String(run.track)
    const { best } = this.db.prepare('SELECT MIN(time) best FROM results WHERE player=? AND track=?').get(player, trackId) as Row
    const { place } = this.db.prepare(
      'SELECT 1+COUNT(*) place FROM (SELECT MIN(time) t FROM results WHERE track=? GROUP BY player) WHERE t<?'
    ).get(trackId, best as number) as Row
    return { best: Number(best), place: Number(place) }
  }

  /** Общая таблица рейтинга: лучшая попытка каждого игрока на выбранной трассе. */
  standings(trackId: string = track.id): Standing[] {
    if (!KNOWN_TRACKS.includes(trackId)) throw new HttpError(400, 'Неизвестная трасса.')
    return this.db.prepare(`
      WITH attempts AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY player ORDER BY time,date,id) n FROM results WHERE track=?
      )
      SELECT r.id, p.name player, r.car, r.track, r.time, r.date
      FROM attempts r JOIN profiles p ON p.id=r.player
      WHERE n=1 ORDER BY r.time, r.date, r.id`).all(trackId) as unknown as Standing[]
  }
}
