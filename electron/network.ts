import type { ConnectionState } from '../shared/desktop-api.js'
import { InvalidCredentials, Store } from './store.js'
import { track, type Profile, type Selection, type Standing } from '../shared/catalog.js'
import type { Difficulty, TimingEvent } from '../shared/course.js'
class Unavailable extends Error {}
class Rejected extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}
type Receipt = { best: number; place: number }
type Run = {
  local: string
  remote?: string
  queue: Promise<void>
  unverified: boolean
  time?: number
  receipt?: Receipt & { online: boolean; pending?: boolean }
}

// REST contract from kkaraumi. The bearer token stays in the main process.
export class NetworkStore {
  private token = ''
  private local: Store
  private run?: Run
  constructor(
    private legacy: Store,
    private cache: Store,
    private base: string
  ) {
    this.local = legacy
  }
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.base) throw new Unavailable('Общий сервер ещё не подключён. Выберите локальную игру.')
    let response: Response, data
    try {
      response = await fetch(this.base + path, {
        method,
        signal: AbortSignal.timeout(4500),
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          ...(this.token ? { Authorization: 'Bearer ' + this.token } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    } catch {
      throw new Unavailable('Нет связи с общим сервером. Доступна локальная игра.')
    }
    if (
      response.status >= 500 ||
      response.status === 408 ||
      (response.status === 429 && !path.startsWith('/api/auth/'))
    )
      throw new Unavailable('Общий сервер временно недоступен.')
    if (response.status === 204) return undefined as T
    if (!response.ok) {
      data = await response.json().catch(() => undefined)
      throw new Rejected(response.status, data?.error ?? 'Сервер отклонил запрос.')
    }
    try {
      return (await response.json()) as T
    } catch (error) {
      if (error instanceof SyntaxError) throw error
      throw new Unavailable('Связь с общим сервером прервалась.')
    }
  }
  async connection(): Promise<ConnectionState> {
    if (!this.base) return 'unconfigured'
    try {
      const health = await this.call<{ ok: boolean }>('GET', '/api/health')
      if (health.ok === true) return 'reachable'
    } catch {
      // A configured origin alone does not establish that the API is responding.
    }
    return 'unreachable'
  }
  private async deviceAuth(register: boolean, name: string, password: string) {
    try {
      return { ...(await this.legacy.auth(register, name, password)), online: false }
    } catch (error) {
      if (register || !(error instanceof InvalidCredentials) || !this.cache.hasProfile(name)) throw error
    }
    const profile = await this.cache.auth(false, name, password)
    this.local = this.cache
    return { ...profile, online: false }
  }
  async auth(register: boolean, name: string, password: string, offline = false) {
    this.token = ''
    this.run = undefined
    this.legacy.logout()
    this.cache.logout()
    this.local = this.legacy
    if (offline || !this.base) return this.deviceAuth(register, name, password)
    let result: { profile: Profile; token: string }
    try {
      result = await this.call('POST', register ? '/api/auth/register' : '/api/auth/login', {
        name,
        password
      })
    } catch (error) {
      if (register || !(error instanceof Unavailable)) throw error
      if (!this.legacy.hasProfile(name) && !this.cache.hasProfile(name))
        throw Error('Нет связи с сервером. Для первого сетевого входа нужен интернет.')
      return this.deviceAuth(false, name, password)
    }
    await this.cache.cacheProfile(result.profile, password)
    this.local = this.cache
    this.token = result.token
    await this.recoverFinishes()
    return { ...result.profile, online: true }
  }
  async logout() {
    const closing = this.token ? this.call<void>('POST', '/api/auth/logout').catch(() => {}) : undefined
    this.token = ''
    this.run = undefined
    this.local.logout()
    await closing
  }
  async select(p: Selection) {
    if (this.token) await this.call('PUT', '/api/me/selection', p)
    this.local.select(p)
  }
  async start(difficulty: Difficulty) {
    const run: Run = { local: this.local.start(difficulty), queue: Promise.resolve(), unverified: false }
    if (this.token) {
      try {
        run.remote = (
          await this.call<{ id: string }>('POST', '/api/runs', { track: track.id, difficulty })
        ).id
      } catch (e) {
        if (!(e instanceof Unavailable)) throw e
        run.unverified = true
      }
    }
    this.run = run
    return { id: run.local, online: !!run.remote }
  }
  timing(id: string, event: TimingEvent) {
    const r = this.run
    if (!r?.remote || r.local !== id || r.unverified || r.receipt) return
    r.queue = r.queue
      .then(async () => {
        if (r.unverified) return
        const send = () => this.call('POST', '/api/runs/' + r.remote + '/timing', event)
        try {
          await send()
        } catch (error) {
          if (event.kind !== 'begin' || !(error instanceof Unavailable)) throw error
          await send()
        }
      })
      .catch(() => {
        r.unverified = true
      })
  }
  // A retry always uses the same server run and the originally saved time.
  private async submitFinish(remote: string, time: number) {
    const token = this.token
    try {
      const receipt = await this.call<Receipt>('POST', '/api/runs/' + remote + '/finish', { time })
      if (token === this.token) this.cache.clearPending(remote)
      return { receipt, pending: false }
    } catch (error) {
      if (!(error instanceof Rejected) || ![400, 403, 404, 410].includes(error.status))
        return { pending: true }
      if (token === this.token) this.cache.clearPending(remote)
      return { pending: false }
    }
  }
  private async recoverFinishes() {
    const token = this.token
    for (const entry of this.cache.pendingFinishes()) {
      if (token !== this.token) break
      if ((await this.submitFinish(entry.remote, entry.time)).pending) break
    }
  }
  async finish(id: string, time: number, crossed: boolean) {
    const r = this.run
    if (!r || r.local !== id || !crossed || (r.time !== undefined && r.time !== time))
      throw Error('Заезд не завершён.')
    if (r.receipt) return r.receipt
    r.time = time
    await r.queue
    if (this.run !== r) throw Error('Заезд уже закрыт.')
    const remote = r.unverified ? undefined : r.remote
    const saved = this.local.finish(id, time, crossed, remote)
    if (remote) {
      const result = await this.submitFinish(remote, time)
      if (result.receipt) return (r.receipt = { ...result.receipt, online: true })
      if (result.pending) return { ...saved, online: false, pending: true }
    }
    return (r.receipt = { ...saved, online: false })
  }
  async standings(route: string = track.id, difficulty: string = 'medium') {
    if (this.token && route === track.id && difficulty !== 'archive') {
      await this.recoverFinishes()
      return this.call<Standing[]>(
        'GET',
        '/api/standings?' + new URLSearchParams({ track: route, difficulty })
      )
    }
    return this.local.standings(route, difficulty)
  }
}
