import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgPath = resolve(root, 'package.json');
const headerPath = resolve(root, 'scripts/userscript-header.txt');

const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
const [major, minor, patch] = String(pkg.version).split('.').map(Number);
const next = `${major}.${minor}.${patch + 1}`;

pkg.version = next;
await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

const header = await readFile(headerPath, 'utf8');
await writeFile(headerPath, header.replace(/^\/\/ @version\s+.*$/m, `// @version      ${next}`), 'utf8');

execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, stdio: 'inherit' });

const run = (args) => execFileSync('git', args, { cwd: root, stdio: 'inherit' });
run(['add', '-A']);
run(['commit', '-m', `release v${next}`]);
run(['push']);
console.log(`released v${next}`);
