const fs = require('node:fs')
const origin = process.env.NIGHTSPRINT_RELEASE_ORIGIN ?? require('../electron/service.json').origin
if (origin && (new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin))
  throw Error('Expected a bare HTTPS service origin')
fs.copyFileSync('electron/runtime-package.json', 'dist-electron/package.json')
fs.writeFileSync('dist-electron/electron/service.json', JSON.stringify({ origin }))
