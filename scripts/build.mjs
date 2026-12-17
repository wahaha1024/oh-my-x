import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const headerPath = resolve(root, 'scripts/userscript-header.txt');
const entry = resolve(root, 'src/main.ts');
const outfile = resolve(root, 'dist/oh-my-x.user.js');

const header = (await readFile(headerPath, 'utf8')).trimEnd();
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  target: ['chrome100', 'firefox102', 'safari15'],
  outfile,
  charset: 'utf8',
  legalComments: 'none',
  logLevel: 'info',
  banner: { js: header + '\n' },
  define: { 'process.env.NODE_ENV': '"production"' },
  metafile: true,
};

async function buildOnce() {
  await mkdir(dirname(outfile), { recursive: true });
  const result = await esbuild.build(options);
  const size = Object.values(result.metafile.outputs)[0]?.bytes ?? 0;
  console.log(`built ${outfile} (${(size / 1024).toFixed(1)} KiB)`);
}

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('watching for changes…');
} else {
  await buildOnce();
}
