import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { TimingEvent } from '../shared/course.js'
import { HttpError, type Store } from './store.js'

export type AppOptions = {
  /** Источники (Origin), которым разрешено обращаться к API из окна игры или из браузера. */
  origins: string[]
}

const MAX_BODY = 8 * 1024
const MAX_FAILS = 10
const FAIL_WINDOW_MS = 10 * 60 * 1000

export function createApp(store: Store, options: AppOptions): Server {
  // Ограничение подбора пароля: не больше MAX_FAILS неудачных входов за окно на связку «адрес + логин».
  let hashing = 0
  const fails = new Map<string, { count: number; reset: number }>()
  const failKey = (req: IncomingMessage, name: unknown) =>
    `${req.socket.remoteAddress}|${String(name).toLowerCase().slice(0, 40)}`
  const blocked = (key: string) => {
    const f = fails.get(key)
    if (f && f.reset < Date.now()) {
      fails.delete(key)
      return false
    }
    return !!f && f.count >= MAX_FAILS
  }
  const noteFail = (key: string) => {
    if (fails.size >= 4096) {
      for (const [old, f] of fails) if (f.reset < Date.now()) fails.delete(old)
      if (fails.size >= 4096 && !fails.has(key)) fails.delete(fails.keys().next().value!)
    }
    const f = fails.get(key)
    if (!f || f.reset < Date.now()) fails.set(key, { count: 1, reset: Date.now() + FAIL_WINDOW_MS })
    else f.count++
  }

  function send(res: ServerResponse, status: number, body?: unknown) {
    if (body === undefined) {
      res.writeHead(status).end()
      return
    }
    const text = JSON.stringify(body)
    res
      .writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(text)
      })
      .end(text)
  }

  async function readJson(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > MAX_BODY) throw new HttpError(413, 'Слишком большой запрос.')
      chunks.push(chunk)
    }
    if (!size) return {}
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      throw new HttpError(400, 'Некорректный JSON.')
    }
  }

  function bearer(req: IncomingMessage): string {
    const header = req.headers.authorization ?? ''
    return header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  }

  function authorize(req: IncomingMessage): { token: string; player: number } {
    const token = bearer(req)
    const player = token ? store.playerByToken(token) : undefined
    if (player === undefined) throw new HttpError(401, 'Войдите в профиль.')
    return { token, player }
  }

  async function route(req: IncomingMessage, res: ServerResponse, url: URL) {
    const { pathname } = url
    const method = req.method ?? 'GET'

    if (pathname === '/api/health' && method === 'GET') return send(res, 200, { ok: true })

    if ((pathname === '/api/auth/register' || pathname === '/api/auth/login') && method === 'POST') {
      const body = (await readJson(req)) as { name?: unknown; password?: unknown }
      const key = failKey(req, typeof body?.name === 'string' ? body.name.normalize('NFKC').trim() : '')
      if (blocked(key)) throw new HttpError(429, 'Слишком много попыток. Повторите позже.')
      if (hashing >= 2) throw new HttpError(429, 'Сервер занят, повторите вход немного позже.')
      hashing++
      try {
        const registering = pathname.endsWith('/register')
        const { id, profile } = registering
          ? await store.register(body?.name, body?.password)
          : await store.login(body?.name, body?.password)
        return send(res, registering ? 201 : 200, { token: store.createSession(id), profile })
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) noteFail(key)
        throw e
      } finally {
        hashing--
      }
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const { token } = authorize(req)
      store.deleteSession(token)
      return send(res, 204)
    }

    if (pathname === '/api/me' && method === 'GET')
      return send(res, 200, store.profile(authorize(req).player))

    if (pathname === '/api/me/selection' && method === 'PUT') {
      const { player } = authorize(req)
      return send(res, 200, store.select(player, await readJson(req)))
    }

    if (pathname === '/api/runs' && method === 'POST') {
      const { player } = authorize(req)
      const body = (await readJson(req)) as { difficulty?: unknown; track?: unknown } | null
      return send(res, 201, { id: store.startRun(player, body?.difficulty, body?.track) })
    }

    const timing = /^\/api\/runs\/([0-9a-f-]{36})\/timing$/.exec(pathname)
    if (timing && method === 'POST') {
      const { player } = authorize(req)
      store.timing(player, timing[1], (await readJson(req)) as TimingEvent)
      return send(res, 204)
    }
    const finish = /^\/api\/runs\/([0-9a-f-]{36})\/finish$/.exec(pathname)
    if (finish && method === 'POST') {
      const { player } = authorize(req)
      const body = (await readJson(req)) as { time?: unknown; gates?: unknown }
      return send(res, 200, store.finishRun(player, finish[1], body?.time))
    }

    if (pathname === '/api/standings' && method === 'GET') {
      authorize(req)
      return send(
        res,
        200,
        store.standings(
          url.searchParams.get('track') ?? undefined,
          url.searchParams.get('difficulty') ?? 'medium'
        )
      )
    }

    throw new HttpError(404, 'Не найдено.')
  }

  return createServer((req, res) => {
    const origin = req.headers.origin
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    if (origin) {
      res.setHeader('Vary', 'Origin')
      if (options.origins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin)
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS')
        res.setHeader('Access-Control-Max-Age', '600')
      }
    }
    if (req.method === 'OPTIONS') return send(res, 204)

    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      return send(res, 400, { error: 'Некорректный адрес.' })
    }
    route(req, res, url).catch((error) => {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message })
      console.error(error)
      send(res, 500, { error: 'Ошибка сервера.' })
    })
  })
}
