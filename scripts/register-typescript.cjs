// Some physics checks load the same TypeScript modules as the renderer from Node.
const fs = require('node:fs')
const { basename } = require('node:path')
const ts = require('typescript')

module.exports = function registerTypeScript(vehicleOverride) {
  require.extensions['.ts'] = (module, filename) => {
    const source = vehicleOverride && basename(filename) === 'vehicle.ts' ? vehicleOverride : filename
    const { outputText } = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true
      }
    })
    module._compile(outputText, filename)
  }
}
