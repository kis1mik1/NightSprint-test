import { resolve } from 'node:path'
import { createApp } from './app.js'
import { openDatabase } from './db.js'
import { Store } from './store.js'

const port = Number(process.env.PORT ?? 3000)
const host = process.env.IP ?? process.env.HOST ?? '127.0.0.1'
const dbPath = process.env.DB_PATH ? resolve(process.env.DB_PATH) : resolve('data', 'nightsprint.sqlite')
const origins = (process.env.CORS_ORIGINS ?? 'sprint://game,http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const db = openDatabase(dbPath)
const server = createApp(new Store(db), { origins })

server.listen(port, host, () => console.log(`NightSprint server: http://${host}:${port}  (БД: ${dbPath})`))

function shutdown() {
  server.close(() => {
    db.close()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 5000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
