// Positions in the coordinate system of Coastal v4, sampled from its approved survey.
export const difficulties = ['easy', 'medium', 'hard'] as const
export type Difficulty = (typeof difficulties)[number]
export function isDifficulty(value: unknown): value is Difficulty {
  return difficulties.includes(value as Difficulty)
}
export const sectors = [
  { s: 1000.0, x: 852.54, z: 395.37 },
  { s: 2000.0, x: 1186.634, z: 1155.709 },
  { s: 3000.0, x: 2033.179, z: 1418.437 },
  { s: 4000.0, x: 2825.266, z: 1943.44 },
  { s: 5000.0, x: 3786.528, z: 2219.077 },
  { s: 6000.0, x: 4747.79, z: 2494.713 },
  { s: 7000.0, x: 5495.424, z: 2931.235 },
  { s: 8000.0, x: 5359.333, z: 3841.31 },
  { s: 9000.0, x: 5754.174, z: 4485.512 },
  { s: 10000.0, x: 6455.947, z: 4268.526 },
  { s: 11000.0, x: 7065.771, z: 4353.886 },
  { s: 11287.154, x: 7296.218, z: 4522.312 }
] as const
export type TimingEvent = {
  kind: 'begin' | 'pause' | 'resume' | 'sector'
  ms: number
  index?: number
  x?: number
  z?: number
}
