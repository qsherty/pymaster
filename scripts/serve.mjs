import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const host = '127.0.0.1';
const port = Number(process.env.PYMASTER_QA_PORT ?? 4175);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid PyMaster port.');
const address = 'http://' + host + ':' + port;
const root = fileURLToPath(new URL('../dist', import.meta.url));
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.map': 'application/json', '.zip': 'application/zip', '.whl': 'application/octet-stream', '.svg': 'image/svg+xml',
};
const headers = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; font-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
};
if (!await stat(resolve(root, 'index.html')).catch(() => null)) {
  console.error('PyMaster is not built. Run npm ci, npm run prepare:offline, and npm run build.');
  process.exit(1);
}
if (!await stat(resolve(root, 'python', 'pyodide.asm.wasm')).catch(() => null)) {
  console.error('Offline Python is missing. Run npm run prepare:offline, then npm run build.');
  process.exit(1);
}

const server = createServer(async (request, response) => {
  const reject = status => { response.writeHead(status, headers); response.end(); };
  if (request.headers.host !== host + ':' + port) return reject(403);
  if (!['GET', 'HEAD'].includes(request.method)) return reject(405);
  let path;
  try {
    const url = new URL(request.url, address);
    path = decodeURIComponent(url.pathname);
  } catch {
    return reject(400);
  }
  if (path === '/') path = '/index.html';
  const file = resolve(root, '.' + path);
  if (!file.startsWith(root + sep)) return reject(403);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return reject(404);
  response.writeHead(200, { ...headers, 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Content-Length': info.size });
  if (request.method === 'HEAD') return response.end();
  const stream = createReadStream(file);
  stream.on('error', () => response.destroy());
  stream.pipe(response);
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'Port ' + port + ' is already in use. Close the earlier local server.' : error.message);
  process.exitCode = 1;
});
const stop = () => server.close();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
if (process.platform === 'win32') process.once('SIGBREAK', stop);

server.listen(port, host, () => {
  console.log('PyMaster ' + address + '  |  Ctrl+C to stop');
  if (process.platform === 'win32' && process.argv.includes('--open') && process.env.PYMASTER_NO_OPEN !== '1') {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', address], { stdio: 'ignore', windowsHide: true });
    browser.on('error', () => console.error('Open ' + address + ' in a browser.'));
    browser.unref();
  }
});
