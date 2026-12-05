import type { Profile, Selection, Standing } from './catalog.js'
import type { Difficulty, TimingEvent } from './course.js'

export type ConnectionState = 'unconfigured' | 'reachable' | 'unreachable'

export interface FinishReceipt {
  best: number
  place: number
  online: boolean
  pending?: boolean
}

export interface DesktopAPI {
  auth(
    register: boolean,
    name: string,
    password: string,
    offline?: boolean
  ): Promise<Profile & { online: boolean }>
  logout(): Promise<void>
  select(selection: Selection): Promise<void>
  connection(): Promise<ConnectionState>
  timing(id: string, event: TimingEvent): Promise<void>
  start(difficulty: Difficulty): Promise<{ id: string; online: boolean }>
  finish(id: string, time: number, crossedFinish: boolean): Promise<FinishReceipt>
  standings(track?: string, difficulty?: string): Promise<Standing[]>
}
