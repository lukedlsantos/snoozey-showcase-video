// capture.mjs: captures every frame the edit needs on Chrome's virtual clock, at 3x pixel ratio.
//
// Usage (from your working folder, after record.mjs and `render.mjs needr`):
//   node <skill>/scripts/capture.mjs desk <part> <fromSec> <toSec>   desktop frames whose capture time is in [from, to)
//   node <skill>/scripts/capture.mjs phone                           the phone frames
//   node <skill>/scripts/capture.mjs --help
// capture-all.sh runs the desktop parts and the phone in parallel.
//
// Env: CONFIG, URL (a local build served by serve.mjs is best), CHROME_PATH.
// Reads vt-need.json (from render.mjs needr) and take/desk.json (from record.mjs).
// Writes vt/full<part>/ or vt/phone/ frames and vt/full<part>.json or vt/phone.json.
//
// Method (keep it): the page loads from navigation under a paused virtual clock and the clock is advanced
// one 1/60 s frame at a time. Frames sit on that exact grid (k = frame number), so none repeats or is
// skipped. Before each step the scroll (from the take's K) and the planned cursor are set for the take
// time o. Page animations are re-timed from performance.now() so they run at real speed, and a 2 px dot
// changes every frame so Chrome always paints a fresh frame. Emulation.setDeviceMetricsOverride puts the
// capture session at DPR 3 (captureScreenshot ignores puppeteer's DPR).
import fs from 'node:fs'; import path from 'node:path';
import { loadConfig } from './config.mjs';
import { fail, helpIfAsked, loadHarness, pageSetup, qio, readJSON, scrollAt, UA_DESKTOP, UA_PHONE } from './lib.mjs';
import { planFor } from './plan.mjs';

helpIfAsked(import.meta.url);
const [which, idx, loS, hiS] = process.argv.slice(2);
const phone = which === 'phone';
if (!phone && !(which === 'desk' && idx && isFinite(+loS) && isFinite(+hiS))) fail('Usage: node capture.mjs desk <part> <fromSec> <toSec>   |   node capture.mjs phone   (--help for more)');
const cfg = loadConfig({ needUrl: true, quiet: true });
const URL = cfg.url;
const START = Math.round(cfg.phone.startOffsetSeconds * 60);   // phone: its take starts after the loader
const NEEDALL = readJSON('vt-need.json', 'Run `node <skill>/scripts/render.mjs needr` first.');
const NEED = NEEDALL[phone ? 'phone' : 'desk'].filter((e) => phone || (e.k / 60 >= +loS && e.k / 60 < +hiS)).map((e) => (phone ? { k: e.k + START, o: e.o, k0: e.k } : e));
if (!NEED.length) { console.log('done', which, idx || '', 0, '(no frames needed in this range)'); fs.mkdirSync('vt', { recursive: true }); fs.writeFileSync(path.resolve('vt', (phone ? 'phone' : 'full' + idx) + '.json'), JSON.stringify({ frames: [] })); process.exit(0); }
const VW = phone ? cfg.phone.width : cfg.viewport.width, VH = phone ? cfg.phone.height : cfg.viewport.height, DPR = 3;
const D5 = readJSON(path.join('take', 'desk.json'), 'Run `node <skill>/scripts/record.mjs` first.');
const PLAN = planFor(D5.rects, cfg);
const mouse = (t) => PLAN.at(t);
let PH_H = 0; const syPhone = (t) => (t < 0.6 ? 0 : PH_H * qio(Math.min(1, (t - 0.6) / cfg.phone.scrollSeconds)));   // t = phone take time (o)
const sy = phone ? syPhone : (t) => scrollAt(D5.K, t);

const h = await loadHarness();
const b = await h.launch({ args: ['--enable-gpu-rasterization', '--ignore-gpu-blocklist'] });
const warm = await b.newPage();
const page = await b.newPage();
for (const pg of [warm, page]) {
  await pg.setUserAgent(phone ? UA_PHONE : UA_DESKTOP);
  await pg.setViewport({ width: VW, height: VH, deviceScaleFactor: DPR, isMobile: phone, hasTouch: phone });
  await pg.evaluateOnNewDocument(pageSetup, { hide: cfg.hideAll, blur: cfg.blur });
  await pg.evaluateOnNewDocument(() => {
    // Drive every CSS animation / transition / Web animation from the virtual clock (performance.now()).
    // Only set currentTime: pausing, or pausing while setting it, hangs captureScreenshot during load.
    window.__syncAnims = (vt) => { for (const a of document.getAnimations()) {
      if (a.__done) continue;
      if (!a.__mine) { if (a.playState === 'paused') continue; a.__mine = true; a.__base = 0; a.__v0 = vt; a.__rate = a.playbackRate || 1; }
      const target = a.__base + (vt - a.__v0) * a.__rate; let end = Infinity; try { end = a.effect.getComputedTiming().endTime; } catch {}
      if (isFinite(end) && target >= end) { a.__done = true; a.currentTime = end; } else a.currentTime = target; } };
    let tick = 0, dot = null;
    const loop = () => { try { window.__syncAnims(performance.now()); } catch {}
      // keep one tiny pixel changing so Chrome always draws a fresh frame for the screenshot
      if (!dot && document.body) { dot = document.createElement('div'); dot.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;z-index:2147483647;pointer-events:none;background:rgba(0,0,0,.01)'; document.documentElement.appendChild(dot); }
      if (dot) dot.style.background = (++tick % 2) ? 'rgba(0,0,0,.010)' : 'rgba(0,0,0,.012)';
      requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  });
}
// Warm the cache so the virtual-clock load is not waiting on the network.
try { await warm.goto(URL, { waitUntil: 'networkidle2', timeout: 120000 }); }
catch (e) { await b.close(); fail(`Could not load ${URL}: ${e.message}\nIs the site served? (node <skill>/scripts/serve.mjs <site root> 8765)`); }
const docH = await warm.evaluate(() => document.documentElement.scrollHeight);
for (let y = 0; y < docH + 500; y += 500) { await warm.evaluate((y) => { window.lenis ? window.lenis.scrollTo(y, { immediate: true, force: true }) : scrollTo(0, y); }, y); await h.sleep(120); }
if (phone) PH_H = await warm.evaluate(() => document.documentElement.scrollHeight - innerHeight);
await warm.close();
// The capture page is created after a warm page has loaded, with emulation set before navigating:
// a page navigated from about:blank under the virtual clock can stay stuck in its intro.
const c = await page.createCDPSession();
await c.send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: DPR, mobile: phone });
if (phone) await c.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await c.send('Emulation.setVirtualTimePolicy', { policy: 'pause' });
const advance = (ms) => new Promise((res) => { c.once('Emulation.virtualTimeBudgetExpired', res); c.send('Emulation.setVirtualTimePolicy', { policy: 'pauseIfNetworkFetchesPending', budget: ms }); });
page.goto(URL).catch(() => {});
await h.sleep(800);
const OUT = path.resolve('vt', phone ? 'phone' : 'full' + idx); fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let nowK = 0, lastM = null, lastY = null; const list = [];
const FR = 1000 / 60;
const step = async (k, o) => {   // inputs for take time `o`, then advance the clock to frame k
  const y = sy(o);
  if (y !== null && y !== lastY) await page.evaluate((y) => { if (window.lenis) window.lenis.scrollTo(y, { immediate: true, force: true }); else window.scrollTo(0, y); }, y).catch(() => {});
  if (y !== null) lastY = y;
  if (!phone) { const m = k < 18 ? null : mouse(o); if (m && (!lastM || Math.abs(m[0] - lastM[0]) + Math.abs(m[1] - lastM[1]) > 0.05)) { await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: m[0], y: m[1] }); lastM = m; } }
  await advance((k - nowK) * FR); nowK = k;
};
const t0 = Date.now(); let prev = { k: 0, o: 0 };
for (let i = 0; i < NEED.length; i++) {
  const { k, o } = NEED[i];
  while (nowK + 1 < k) { const kk = nowK + 1; const u = (kk - prev.k) / Math.max(1, k - prev.k); await step(kk, prev.o + (o - prev.o) * Math.max(0, Math.min(1, u))); }   // fast-forward (no capture)
  if (k > nowK) await step(k, o);
  prev = { k, o };
  const data = await Promise.race([c.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 }).then((x) => x.data), new Promise((r) => setTimeout(() => r(null), 20000))]);
  if (!data) { console.log('capture stuck at k', k, '- re-run this part on its own'); await b.close().catch(() => {}); process.exit(3); }
  const fn = path.join(OUT, String(i).padStart(5, '0') + '.jpg'); fs.writeFileSync(fn, Buffer.from(data, 'base64'));
  const S = (phone || !cfg.watch) ? null : await page.evaluate((w) => { const el = document.querySelector(w); if (!el) return null; const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, +(getComputedStyle(el).opacity || 0)]; }, cfg.watch);
  list.push({ t: +((NEED[i].k0 ?? k) / 60).toFixed(5), o, f: fn, S });
  if (i % 100 === 0) console.log(which, idx || '', i, '/', NEED.length, 'k', k, ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
fs.writeFileSync(path.resolve('vt', (phone ? 'phone' : 'full' + idx) + '.json'), JSON.stringify({ frames: list }));
await b.close(); console.log('done', which, idx || '', list.length);
process.exit(0);   // leftover browser sockets can keep node alive after close() when parts run in parallel
