import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const source = dirname(require.resolve('pyodide/package.json'));
const release = JSON.parse(await readFile(join(source, 'package.json'), 'utf8')).version;
const lock = JSON.parse(await readFile(join(source, 'pyodide-lock.json'), 'utf8'));
const target = join(root, 'public', 'python');
await mkdir(target, { recursive: true });

for (const name of ['pyodide.mjs', 'pyodide.mjs.map', 'pyodide.asm.js', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json']) {
  await copyFile(join(source, name), join(target, name));
}
const numpy = lock.packages.numpy;
const wheel = join(target, numpy.file_name);
const digest = data => createHash('sha256').update(data).digest('hex');
const previous = await readFile(wheel).catch(() => null);
if (!previous || digest(previous) !== numpy.sha256) {
  const urls = [
    'https://cdn.jsdelivr.net/pyodide/v' + release + '/full/' + numpy.file_name,
    'https://github.com/pyodide/pyodide/releases/download/' + release + '/' + numpy.file_name,
  ];
  const reasons = [];
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(35_000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (digest(bytes) !== numpy.sha256) throw new Error('SHA-256 mismatch');
      await writeFile(wheel + '.part', bytes);
      await rename(wheel + '.part', wheel);
      break;
    } catch (error) {
      reasons.push(error.message);
    }
  }
  const actual = await readFile(wheel).catch(() => null);
  if (!actual || digest(actual) !== numpy.sha256) throw new Error('NumPy wheel unavailable: ' + reasons.join(', '));
}
console.log('Local Pyodide ' + release + ' / Python ' + lock.info.python + ' / NumPy ' + numpy.version + ' ready (wheel SHA-256 verified)');
