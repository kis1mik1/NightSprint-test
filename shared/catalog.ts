export const testTrack = { id: 'night-test-v1', name: 'Северная дуга' }
export const downtown = { id: 'downtown-sprint-v1', name: 'Ночной квартал' }
export const town04 = {
  id: 'town04-mountain-interchange-sprint-v1',
  name: 'Town04 · Развязка',
  checkpoints: 25
}
export const coastalV1 = { id: 'coastal-sprint-v1', name: 'Coastal · первая версия' }
export const coastalV2 = { id: 'coastal-sprint-v2', name: 'Coastal · версия 2' }
export const coastalV3 = { id: 'coastal-sprint-v3', name: 'Coastal · версия 3' }
export const track = { id: 'coastal-sprint-v4', name: 'Coastal · Береговой спринт' }
export const archivedTracks = [coastalV3, coastalV2, coastalV1, town04, downtown, testTrack]
export const knownTrackIds = [track, ...archivedTracks].map((route) => route.id)
const wheels = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']
const sprintTopKmh = 326
export const cars = [
  {
    id: 'selva',
    name: 'Selva',
    body: 'Среднемоторный суперкар',
    file: 'assets/cars/selva-race.glb',
    showroom: 'assets/cars/selva-showroom.glb',
    batch: true,
    wheels,
    steering: ['Steer_FL', 'Steer_FR'],
    specs: { power: 515, top: sprintTopKmh, acceleration: 3.1, braking: 33 },
    physics: {
      transmission: {
        topKmh: sprintTopKmh,
        ratios: [3.03, 2.08, 1.55, 1.2, 0.98, 0.764],
        finalDrive: 4.08,
        torque: 1000,
        launchTorque: 480,
        reverseTorque: 950,
        upshift: 7600,
        cylinders: 8
      },
      grip: 1.55,
      brakes: 1.19,
      mass: 1430,
      width: 2.0199,
      length: 4.3197,
      height: 1.1909,
      frontZ: -1.339,
      rearZ: 1.339,
      frontX: 0.833,
      rearX: 0.8434,
      frontRadius: 0.3343,
      rearRadius: 0.3503
    },
    paints: [{ id: 'rose' }, { id: 'plum' }]
  },
  {
    id: 'vector-rs',
    name: 'Vector RS',
    body: 'Закрытый спортпрототип',
    file: 'assets/cars/vector-rs-race.glb',
    showroom: 'assets/cars/vector-rs-showroom.glb',
    batch: true,
    wheels,
    steering: ['Steer_FL', 'Steer_FR'],
    specs: { power: 430, top: sprintTopKmh, acceleration: 3.1, braking: 39 },
    physics: {
      transmission: {
        continuous: true,
        topKmh: sprintTopKmh,
        ratios: [3.91, 2.45, 1.81, 1.42, 1.15, 0.78],
        finalDrive: 3.88,
        torque: 950,
        launchTorque: 485,
        reverseTorque: 620,
        upshift: 6900,
        cylinders: 6
      },
      grip: 1.46,
      brakes: 0.98,
      mass: 1370,
      width: 2.29,
      length: 4.3574,
      height: 1.1489,
      frontZ: -1.3994,
      rearZ: 1.3994,
      frontX: 0.9761,
      rearX: 0.9821,
      frontRadius: 0.3833,
      rearRadius: 0.3833
    },
    paints: [{ id: 'cobalt' }, { id: 'graphite' }]
  }
]
const previousSlots: Record<string, string> = {
  chaser: 'selva',
  midengine: 'selva',
  skyline: 'vector-rs',
  coupe90: 'vector-rs'
}
export function profileSelection(car: string, paint: string) {
  const model =
    cars.find((row) => row.id === (Object.hasOwn(previousSlots, car) ? previousSlots[car] : car)) ?? cars[0]
  return {
    car: model.id,
    paint: model.paints.find((finish) => finish.id === paint)?.id ?? model.paints[0].id
  }
}
export type Selection = { car: string; paint: string }
export type Profile = Selection & { name: string }
/** Competition ranking for standings already ordered by ascending race time. */
export function rankStandings<T extends { time: number }>(rows: readonly T[]) {
  let place = 0
  return rows.map((row, index) => {
    if (index === 0 || row.time !== rows[index - 1].time) place = index + 1
    return { ...row, place }
  })
}

export type Standing = { id: string; player: string; car: string; track: string; time: number; date: string }
export function lookup({ car, paint }: Selection) {
  const model = cars.find((row) => row.id === car)
  const finish = model?.paints.find((row) => row.id === paint)
  if (!model || !finish) throw Error('Неизвестная машина или раскраска.')
  return { model, finish }
}

export function carName(id: string) {
  return (
    cars.find((car) => car.id === id)?.name ??
    {
      chaser: 'Позиция Chaser',
      skyline: 'Позиция Skyline',
      midengine: 'Среднемоторный суперкар',
      coupe90: 'Купе 90-х'
    }[id] ??
    id
  )
}
