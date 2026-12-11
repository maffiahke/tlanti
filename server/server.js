/*
 * Local dev server — serves the static mirror on 127.0.0.1:8741 and delegates all
 * API routes to the SAME shared logic the Vercel serverless functions use (api/_lib.js).
 *
 * Run:  node server/server.js     →  http://127.0.0.1:8741/index.html
 *
 * Configuration (env vars or server/stackhero.json — see api/_lib.js):
 *   STACKHERO_ACCOUNT_ID / STACKHERO_SECRET_KEY  — real M-Pesa STK pushes when both are set;
 *                                                  otherwise DEMO mode (simulated prompts).
 *   STACKHERO_WEBHOOK_SECRET, PUBLIC_BASE_URL, KV_REST_API_URL, KV_REST_API_TOKEN.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleApi } = require('../api/_lib.js');

const PORT = Number(process.env.PORT) || 8741;
const HOST = process.env.HOST || '127.0.0.1';
const SITE_ROOT = path.join(__dirname, '..', 'talantasportscenter.com');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};

function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p.endsWith('/')) p += 'index.html';
  const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(SITE_ROOT, safe);
  if (!file.startsWith(SITE_ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (fs.existsSync(file + '.html')) file += '.html';
    else { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<h1>404</h1><p><a href="/index.html">Back to the match</a></p>'); return; }
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}

// load server/stackhero.json values into the environment (env vars win)
(() => {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'stackhero.json'), 'utf8'));
    const map = {
      account_id: 'STACKHERO_ACCOUNT_ID', secret_key: 'STACKHERO_SECRET_KEY',
      webhook_secret: 'STACKHERO_WEBHOOK_SECRET', public_base_url: 'PUBLIC_BASE_URL',
      crypto_address: 'CRYPTO_ADDRESS', crypto_network: 'CRYPTO_NETWORK',
    };
    for (const [k, v] of Object.entries(map)) {
      if (cfg[k] && !process.env[v]) process.env[v] = String(cfg[k]);
    }
  } catch (e) { /* no config file — env vars only */ }
})();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  try {
    const handled = await handleApi(req, res, url, process.env);
    if (handled !== null) return;
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname);
    res.writeHead(405); res.end('Method not allowed');
  } catch (err) {
    console.error('[error]', req.method, url.pathname, err);
    if (!res.headersSent) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'Something went wrong. Please try again.' })); }
  }
});

const live = process.env.STACKHERO_ACCOUNT_ID && process.env.STACKHERO_SECRET_KEY;
console.log('Talanta Sports City ticketing server (local)');
console.log('  site:    http://' + HOST + ':' + PORT + '/index.html');
console.log('  gateway: Stack Hero — ' + (live ? 'LIVE credentials loaded' : 'DEMO mode (no credentials): prompts are simulated and auto-confirm after ~8s'));
server.listen(PORT, HOST);
