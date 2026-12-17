import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The DOM test loads the built bundle, so make sure it is current.
await new Promise((resolveBuild, rejectBuild) => {
  const build = spawn(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'inherit' });
  build.on('exit', (code) => (code === 0 ? resolveBuild() : rejectBuild(new Error(`build failed: ${code}`))));
});

// The source uses extensionless imports, which Node's type-stripping loader
// cannot resolve. Bundle the pure-logic modules to plain ESM for tests.
await esbuild.build({
  entryPoints: [resolve(root, 'src/core/utils.ts'), resolve(root, 'src/core/network.ts')],
  outdir: resolve(root, 'tests/.build'),
  format: 'esm',
  bundle: true,
  platform: 'neutral',
  target: 'node20',
  outExtension: { '.js': '.mjs' },
  logLevel: 'error',
});

const child = spawn(
  process.execPath,
  ['--test', '--test-force-exit', 'tests/core.test.mjs', 'tests/spam.test.mjs', 'tests/dom.test.mjs', 'tests/geometry.test.mjs'],
  {
    cwd: root,
    stdio: 'inherit',
  },
);
child.on('exit', (code) => process.exit(code ?? 1));
