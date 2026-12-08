// serve.mjs: a small static server for the local build. Parallel captures choke python's http.server.
//
// Usage: node <skill>/scripts/serve.mjs <site root> [port]     (default port 8765, listens on 127.0.0.1)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const arg = process.argv[2];
if (!arg || arg === '--help' || arg === '-h') { console.log('Usage: node serve.mjs <site root> [port]   (default port 8765)'); process.exit(arg ? 0 : 2); }
const ROOT = path.resolve(arg), PORT = +(process.argv[3] || 8765);
if (!fs.existsSync(ROOT) || !fs.statSync(ROOT).isDirectory()) { console.error(`Not a folder: ${ROOT}`); process.exit(2); }
const T = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ico': 'image/x-icon', '.txt': 'text/plain', '.xml': 'application/xml' };
http.createServer((req, res) => {
  let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  let f = path.join(ROOT, p);
  if (f !== ROOT && !f.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  try { if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html'); } catch {}
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('not found'); } res.writeHead(200, { 'content-type': T[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'max-age=3600' }); res.end(d); });
}).on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use; pass another port.` : e.message); process.exit(1); })
  .listen(PORT, '127.0.0.1', () => console.log('serving', ROOT, 'at', `http://127.0.0.1:${PORT}/`));
