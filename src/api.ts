import type { Profile, Selection, Standing } from '../electron/catalog'

/** Адрес сервера. Меняется переменной VITE_API_URL при сборке (см. README). */
const base = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/$/, '')

// Токен сессии живёт только в памяти: после закрытия игры нужно войти заново.
let token: string | undefined

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  let res: Response
  try {
    res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new Error('Нет связи с сервером.')
  }
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => undefined) as { error?: string } | undefined
  if (!res.ok) throw new Error(data?.error ?? `Ошибка сервера (${res.status}).`)
  return data as T
}

/** Те же методы, что раньше отдавал Electron через IPC, но поверх REST API. */
export const sprint = {
  async auth(register: boolean, name: string, password: string): Promise<Profile> {
    const r = await call<{ token: string; profile: Profile }>('POST', register ? '/api/auth/register' : '/api/auth/login', { name, password })
    token = r.token
    return r.profile
  },
  async logout(): Promise<void> {
    try { if (token) await call<void>('POST', '/api/auth/logout') } finally { token = undefined }
  },
  async select(selection: Selection): Promise<void> {
    await call<Profile>('PUT', '/api/me/selection', selection)
  },
  async start(): Promise<string> {
    return (await call<{ id: string }>('POST', '/api/runs')).id
  },
  finish(id: string, time: number, gates: number): Promise<{ best: number; place: number }> {
    return call('POST', `/api/runs/${encodeURIComponent(id)}/finish`, { time, gates })
  },
  standings(track?: string): Promise<Standing[]> {
    return call('GET', '/api/standings' + (track ? `?track=${encodeURIComponent(track)}` : ''))
  }
}
