import { sectors, type TimingEvent } from '../../shared/course'

type ClockSample = {
  readyIn: number
  elapsed: number
  finished: boolean
  progress: number
  x: number
  z: number
}

/** Converts the local race clock into ordered events for one ranked run. */
export class RaceTiming {
  private began = false
  private nextSector = 0
  private paused = false

  constructor(private send: (event: TimingEvent) => void) {}

  pause(stopped: boolean, race: ClockSample) {
    if (!this.began || race.finished || stopped === this.paused) return
    this.paused = stopped
    this.send({ kind: stopped ? 'pause' : 'resume', ms: Math.floor(race.elapsed * 1000) })
  }

  update(race: ClockSample) {
    if (race.readyIn > 0) return
    if (!this.began) {
      this.began = true
      this.send({ kind: 'begin', ms: 0 })
    }
    const sector = sectors[this.nextSector]
    const final = this.nextSector === sectors.length - 1
    if (sector && (final ? race.finished : race.progress >= sector.s)) {
      this.send({
        kind: 'sector',
        index: this.nextSector++,
        x: race.x,
        z: race.z,
        ms: Math.floor(race.elapsed * 1000)
      })
    }
  }
}
