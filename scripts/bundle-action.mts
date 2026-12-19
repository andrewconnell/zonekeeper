// Bundles the Action (src/action/main.ts and everything it imports,
// ajv and yaml included) into the one committed file GitHub runs,
// dist/action/index.js. A JavaScript Action cannot install packages at
// run time, so the bundle has to carry them. `npm run build` runs this
// after tsc; CI fails when the committed bundle differs from a fresh one.
import { build } from 'esbuild';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

await build({
  entryPoints: [resolve(ROOT, 'src/action/main.ts')],
  outfile: resolve(ROOT, 'dist/action/index.js'),
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  // ajv is CommonJS: give its require() calls something to call in ESM
  banner: { js: "import { createRequire as __zkRequire } from 'node:module';\nconst require = __zkRequire(import.meta.url);" },
  legalComments: 'eof',
  logLevel: 'warning',
});
