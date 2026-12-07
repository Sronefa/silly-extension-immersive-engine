// Serves the standalone app's web side in a plain browser, for development and the browser tests, and plays the
// native side's part: it keeps keys (in memory, or in IEE_SECRETS_FILE) and makes the provider calls, adding the key
// the same way app/src-tauri/src/lib.rs does.
// Run: node scripts/app-serve.mjs [--watch] [--build]   (port 5173, or APP_PORT)
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.APP_PORT ?? 5173);
const dist = fileURLToPath(new URL('../app/dist/', import.meta.url));
const secretsFile = process.env.IEE_SECRETS_FILE;
const secrets = new Map(secretsFile && existsSync(secretsFile) ? Object.entries(JSON.parse(await readFile(secretsFile, 'utf8'))) : []);
const inflight = new Map();

if (process.argv.includes('--watch') || process.argv.includes('--build')) {
  const esbuild = await import('esbuild');
  const { appOptions, copyStatic } = await import('./build-app.mjs');
  copyStatic();
  if (process.argv.includes('--watch')) await (await esbuild.context({ ...appOptions, minify: false, sourcemap: 'inline' })).watch();
  else await esbuild.build(appOptions);
}

// The page gets the app's real Content-Security-Policy (from tauri.conf.json), so anything the app's web view would
// refuse (eval, a blocked host) fails here too, in development and in the tests. IEE_NO_CSP=1 leaves it off.
const tauriConf = JSON.parse(await readFile(new URL('../app/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const CSP = process.env.IEE_NO_CSP ? null : tauriConf.app?.security?.csp ?? null;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.map': 'application/json', '.wasm': 'application/wasm' };

const saveSecrets = () => (secretsFile ? writeFile(secretsFile, JSON.stringify(Object.fromEntries(secrets))) : Promise.resolve());

function headersOf(r) {
  const h = {};
  for (const [k, v] of Object.entries(r.headers ?? {})) if (!/^(authorization|x-api-key|x-goog-api-key)$/i.test(k)) h[k] = v;
  if (r.secretId) {
    const key = secrets.get(r.secretId);
    if (!key) throw new Error(`no key saved for ${r.secretId}`);
    if ((r.auth ?? 'bearer') === 'bearer') h.authorization = `Bearer ${key}`;
    else if (r.auth === 'x-api-key') h['x-api-key'] = key;
    else if (r.auth === 'x-goog-api-key') h['x-goog-api-key'] = key;
  }
  return h;
}

async function call(r) {
  const ctrl = new AbortController();
  if (r.id) inflight.set(r.id, ctrl);
  try {
    return await fetch(r.url, { method: r.method ?? 'POST', headers: headersOf(r), body: r.body ?? undefined, signal: ctrl.signal });
  } finally {
    if (r.id) inflight.delete(r.id);
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const json = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(obj === undefined ? '' : JSON.stringify(obj));
  };
  try {
    if (req.method === 'POST' && url.pathname.startsWith('/__iee/')) {
      let raw = '';
      for await (const c of req) raw += c;
      const body = raw ? JSON.parse(raw) : {};
      switch (url.pathname.slice(7)) {
        case 'secret/set':
          secrets.set(body.id, body.value);
          await saveSecrets();
          return json(200, 'dev-server');
        case 'secret/has':
          return json(200, !!secrets.get(body.id));
        case 'secret/delete':
          secrets.delete(body.id);
          await saveSecrets();
          return json(200);
        case 'request': {
          const r = await call(body);
          return json(200, { status: r.status, body: body.binary ? Buffer.from(await r.arrayBuffer()).toString('base64') : await r.text() });
        }
        case 'stream': {
          const r = await call(body);
          res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-iee-status': String(r.status) });
          if (r.body) for await (const chunk of r.body) res.write(chunk);
          return res.end();
        }
        case 'abort':
          inflight.get(body.id)?.abort();
          return json(200);
        case 'info':
          return json(200, { version: process.env.npm_package_version ?? 'dev', os: 'browser', arch: process.arch });
        default:
          return json(404, `no route ${url.pathname}`);
      }
    }
    // Tests: a local stand-in for Hugging Face (IEE_MODELS_DIR/<org>/<model>/resolve/main/...).
    const models = process.env.IEE_MODELS_DIR;
    const root = models && url.pathname.startsWith('/models/') ? normalize(models) : dist;
    const rel = root === dist ? url.pathname : url.pathname.slice('/models'.length);
    const path = normalize(join(root, decodeURIComponent(rel === '/' ? '/index.html' : rel)));
    if (!path.startsWith(root) || !existsSync(path)) return json(404, 'not found');
    const data = await readFile(path);
    const head = { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' };
    if (CSP && extname(path) === '.html') head['content-security-policy'] = CSP;
    res.writeHead(200, head);
    res.end(data);
  } catch (error) {
    if (!res.headersSent) json(502, String(error?.message ?? error));
    else res.end();
  }
});

server.listen(port, '127.0.0.1', () => console.log(`app on http://127.0.0.1:${port}/`));
