export const testTrack = {id:'night-test-v1',name:'Северная дуга'}
export const downtown = {id:'downtown-sprint-v1',name:'Ночной квартал'}
export const town04={id:'town04-mountain-interchange-sprint-v1',name:'Town04 · Развязка',checkpoints:25}
export const coastalV1={id:'coastal-sprint-v1',name:'Coastal · первая версия'}
export const coastalV2={id:'coastal-sprint-v2',name:'Coastal · версия 2'}
export const coastalV3={id:'coastal-sprint-v3',name:'Coastal · версия 3'}
export const track={id:'coastal-sprint-v4',name:'Coastal · Береговой спринт',checkpoints:25}
const wheels = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR']
export const cars = [
  { id:'midengine', name:'Среднемоторный суперкар', body:'Mid-engine Supercar', file:'assets/cars/mid-engine-supercar.glb', batch:true,
    physics:{transmission:{ratios:[3.10,2.13,1.58,1.23,1.00,.75],finalDrive:4.08,torque:950,upshift:7600,cylinders:8},grip:1.55,brakes:1.12,mass:1340,width:2.09,length:4.631,height:1.186,frontZ:-1.27,rearZ:1.43,frontX:.90095,rearX:.95615,frontRadius:.34,rearRadius:.358}, scale:1, yaw:0, wheels, steering:['Steer_FL','Steer_FR'],
    paintMaterials:['paint'], motif:'sakura',
    paints:[{id:'rose',name:'Сакура · жемчуг',color:'#ecd6c9'},{id:'plum',name:'Сакура · слива',color:'#58294e'}] },
  { id:'coupe90', name:'Купе 90-х', body:'Японское дорожное купе', file:'assets/cars/coupe90.glb', batch:true,
    physics:{transmission:{ratios:[3.32,2.08,1.54,1.21,.98,.69],finalDrive:3.88,torque:990,launchTorque:620,upshift:6900,cylinders:6},grip:1.46,brakes:1.04,mass:1460,width:2.092,length:4.493,height:1.284,frontZ:-1.265,rearZ:1.265,frontX:.87105,rearX:.87105,frontRadius:.325,rearRadius:.325}, scale:1, yaw:0, wheels, steering:['Steer_FL','Steer_FR'],
    paintMaterials:['paint'], motif:'waves',
    paints:[{id:'cobalt',name:'Волны · кобальт',color:'#2d5899'},{id:'graphite',name:'Волны · графит',color:'#434b5b'}] }
]
export type Selection = {car:string; paint:string}
export type Profile = Selection & {name:string}
export type Standing = {id:string; player:string; car:string; track:string; time:number; date:string}
export function lookup({car,paint}:Selection){
  const model=cars.find(row=>row.id===car)
  const finish=model?.paints.find(row=>row.id===paint)
  if(!model || !finish)throw Error('Неизвестная машина или раскраска.')
  return {model,finish}
}

export function carName(id:string){
  return cars.find(car=>car.id===id)?.name ?? ({chaser:'Позиция Chaser', skyline:'Позиция Skyline'}[id] ?? id)
}
