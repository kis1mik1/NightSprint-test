import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cars, lookup, track, coastalV3,coastalV2,coastalV1, town04, downtown, testTrack, type Selection } from './catalog.js'

const derive=promisify(scrypt)
export class Store {
  private db:DatabaseSync
  private user?:number
  private run?:{id:string;car:string}
  constructor(path:string){
    this.db=new DatabaseSync(path)
    this.db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS profiles(id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL, car TEXT NOT NULL, paint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS results(id TEXT PRIMARY KEY, player INTEGER NOT NULL REFERENCES profiles(id), car TEXT NOT NULL, track TEXT NOT NULL, time INTEGER NOT NULL CHECK(time>0), date TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS track_times ON results(track,time);
      UPDATE profiles SET car=CASE car WHEN 'chaser' THEN 'midengine' ELSE 'coupe90' END WHERE car IN ('chaser','skyline');`)
  }
  async auth(register:boolean,name:string,password:string){
    if(typeof name!=='string'||typeof password!=='string')throw Error('Введите логин и пароль.')
    name=name.normalize('NFKC').trim()
    if(!name || name.length>40 || !password || password.length>256)throw Error('Проверьте логин и пароль.')
    const login=name.toLowerCase()
    let row=this.db.prepare('SELECT * FROM profiles WHERE login=?').get(login)
    if(register){
      if(row)throw Error('Этот логин уже занят.')
      if(password.length<8)throw Error('Для нового профиля нужен пароль от 8 символов.')
      const salt=randomBytes(16), hash=await derive(password,salt,64) as Buffer
      this.db.prepare('INSERT INTO profiles(login,name,salt,hash,car,paint) VALUES(?,?,?,?,?,?)').run(login,name,salt,hash,cars[0].id,cars[0].paints[0].id)
      row=this.db.prepare('SELECT * FROM profiles WHERE login=?').get(login)
    }else{
      const hash=await derive(password,row?.salt as Uint8Array ?? Buffer.alloc(16),64) as Buffer
      if(!row || !timingSafeEqual(hash,row.hash as Uint8Array))throw Error('Неверный логин или пароль.')
    }
    this.user=Number(row!.id);this.run=undefined
    return {name:row!.name,car:row!.car,paint:row!.paint}
  }
  logout(){this.user=undefined;this.run=undefined}
  private player(){if(!this.user)throw Error('Войдите в профиль.');return this.user}
  select(p:Selection){lookup(p);this.db.prepare('UPDATE profiles SET car=?,paint=? WHERE id=?').run(p.car,p.paint,this.player())}
  start(){
    const row=this.db.prepare('SELECT car FROM profiles WHERE id=?').get(this.player())!
    this.run={id:randomUUID(),car:String(row.car)}
    return this.run.id
  }
  finish(id:string, time:number, gates:number){
    const player=this.player()
    if(id!==this.run?.id || !this.run || gates!==track.checkpoints || !Number.isSafeInteger(time) || time<=0)throw Error('Заезд не завершён.')
    this.db.prepare('INSERT INTO results VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').run(id,player,this.run.car,track.id,time,new Date().toISOString())
    const {best}=this.db.prepare('SELECT MIN(time) best FROM results WHERE player=? AND track=?').get(player,track.id)!
    const {place}=this.db.prepare('SELECT 1+COUNT(*) place FROM (SELECT MIN(time) t FROM results WHERE track=? GROUP BY player) WHERE t<?').get(track.id,best)!
    return {best:Number(best),place:Number(place)}
  }
  standings(trackId:string=track.id){this.player();if(![track.id,coastalV3.id,coastalV2.id,coastalV1.id,town04.id,downtown.id,testTrack.id].includes(trackId))throw Error('Неизвестная трасса.');return this.db.prepare(`WITH attempts AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY player ORDER BY time,date,id) n FROM results WHERE track=?
  ) SELECT r.id,p.name player,r.car,r.track,r.time,r.date FROM attempts r JOIN profiles p ON p.id=r.player
    WHERE n=1 ORDER BY r.time,r.date,r.id`).all(trackId)}
}
