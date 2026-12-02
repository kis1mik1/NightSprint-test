import type {Profile,Selection,Standing} from '../electron/catalog'
declare global {
  interface Window {sprint:{
    auth(register:boolean,name:string,password:string):Promise<Profile>
    logout():Promise<void>; select(selection:Selection):Promise<void>
    start():Promise<string>; finish(id:string,time:number,gates:number):Promise<{best:number;place:number}>
    standings(track?:string):Promise<Standing[]>
  }}
}
