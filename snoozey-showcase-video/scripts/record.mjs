// record.mjs: one choreographed live take of the page, the timing source for the whole film.
//
// Usage (run from your working folder, the one holding showcase.config.json):
//   node <skill>/scripts/record.mjs            record the take into take/ (desk.json + reference frames)
//   node <skill>/scripts/record.mjs --check    only check the config, no browser
//   node <skill>/scripts/record.mjs --help
//
// Env: CONFIG (config path, default ./showcase.config.json), URL (overrides the config url),
//      OUTDIR (default ./take), CHROME_PATH (Chrome or chrome-headless-shell).
//
// What it does: loads the page at the config viewport (1440x810 @2x by default), waits introSeconds on
// the hero, then scrolls through config "sections" (scroll keyframes K are measured in the page from
// the selectors), glides the cursor to each config "hover" and holds, and logs scroll, cursor events
// and the optional "watch" element. It writes take/desk.json: { frames, log, ev, K, rects, warnings,
// lenis, vw, vh, end }. capture.mjs replays K and the planned cursor on Chrome's virtual clock.
import fs from 'node:fs'; import path from 'node:path';
import { loadConfig } from './config.mjs';
import { helpIfAsked, loadHarness, pageSetup, UA_DESKTOP } from './lib.mjs';
import { planFor } from './plan.mjs';

helpIfAsked(import.meta.url);
if (process.argv.includes('--check')) { const c = loadConfig(); console.log(`config OK (${c.file}): ${c.sections.length} sections, ${c.hovers.length} hovers, take ${c.timeline.end.toFixed(1)} s`); process.exit(0); }
const cfg = loadConfig({ needUrl: true });
const h = await loadHarness();
const URL = cfg.url;
const { width: VW, height: VH, dpr: DPR } = cfg.viewport;
const END = cfg.timeline.end;
const MEASURE_AT = Math.max(0.5, cfg.introSeconds - 1.6);   // positions are measured once the loader is gone

const b = await h.launch({ args: ['--enable-gpu-rasterization', '--ignore-gpu-blocklist'] });
const page = await b.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
await page.setUserAgent(UA_DESKTOP);
await page.setViewport({ width: VW, height: VH, deviceScaleFactor: DPR });
await page.evaluateOnNewDocument(pageSetup, { hide: cfg.hideAll, blur: cfg.blur });
// In-page logger: scroll position every frame, pointer events, and the optional watched element.
await page.evaluateOnNewDocument((watch) => {
  window.__log = []; window.__ev = [];
  const now = () => performance.timeOrigin + performance.now();
  addEventListener('pointermove', (e) => { window.__ev.push({ t: now(), k: 'm', x: e.clientX, y: e.clientY }); }, true);
  addEventListener('pointerdown', (e) => window.__ev.push({ t: now(), k: 'd', x: e.clientX, y: e.clientY }), true);
  const tick = () => {
    const rec = { t: now(), sy: scrollY };
    if (watch) { const el = document.querySelector(watch); if (el) { const r = el.getBoundingClientRect(); rec.S = [r.left + r.width / 2, r.top + r.height / 2, +(getComputedStyle(el).opacity || 0)]; } }
    window.__log.push(rec); requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, cfg.watch);

const c = await page.createCDPSession();
const frames = [];
c.on('Page.screencastFrame', ({ data, metadata, sessionId }) => { frames.push({ data, ts: metadata.timestamp }); c.send('Page.screencastFrameAck', { sessionId }).catch(() => {}); });

// Warm-up: load the page and scroll through once so every image is cached.
try { await page.goto(URL, { waitUntil: 'networkidle2', timeout: 90000 }); }
catch (e) { console.error(`Could not load ${URL}: ${e.message}\nIs the site served? (node <skill>/scripts/serve.mjs <site root> 8765)`); await b.close(); process.exit(1); }
const docH = await page.evaluate(() => document.documentElement.scrollHeight);
for (let y = 0; y < docH + 400; y += 400) { await page.evaluate((y) => { window.lenis ? window.lenis.scrollTo(y, { immediate: true, force: true }) : scrollTo(0, y); }, y); await h.sleep(250); }
await h.sleep(1500);
await page.goto('about:blank');
await c.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: VW * DPR, maxHeight: VH * DPR, everyNthFrame: 1 });
await h.sleep(300);
const T0 = Date.now();
const sleep = h.sleep;
const RECTS = { hovers: cfg.hovers.map(() => null) };
let plan = planFor(RECTS, cfg);

await page.goto(URL, { waitUntil: 'domcontentloaded' });
let [mx, my] = plan.at(0);
await page.mouse.move(mx, my);
// The scroll timeline runs in the page (smooth). Section positions are measured at MEASURE_AT.
await page.evaluate((T0, sections, intro, measureAt, end) => {
  const start = () => {
    const vh = innerHeight, maxS = document.documentElement.scrollHeight - vh, warn = [];
    const clamp = (v) => Math.max(0, Math.min(maxS, v));
    let t = intro, prev = 0;
    const K = [[intro, 0]];
    for (const s of sections) {
      let y = prev;
      if (s.selector === '@bottom') y = maxS;
      else {
        const e = document.querySelector(s.selector);
        if (!e) warn.push(`section ${s.selector} not found; the take holds where it is`);
        else {
          const top = e.getBoundingClientRect().top + scrollY, h = e.offsetHeight;
          y = s.align === 'center' ? top - (vh - h) / 2 : s.align === 'end' ? top + h - vh : top;
          y = clamp(y + (s.offset || 0));
        }
      }
      t += s.scroll; K.push([t, y, s.ease]);
      t += s.hold; if (s.hold > 0) K.push([t, y]);
      prev = y;
    }
    window.__K = K; window.__warn = warn;
    const io = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
    const L = window.lenis;
    const f = () => {
      const tt = (Date.now() - T0) / 1000; let v = K[0][1];
      if (tt >= K[K.length - 1][0]) v = K[K.length - 1][1];
      else for (let i = 0; i < K.length - 1; i++) if (tt >= K[i][0] && tt < K[i + 1][0]) { const p = (tt - K[i][0]) / (K[i + 1][0] - K[i][0]); const m = K[i + 1][2]; const e = m === 'io' ? io(p) : m === 'sine' ? (1 - Math.cos(Math.PI * p)) / 2 : m === 'lin' ? p : 0; v = K[i][1] + (K[i + 1][1] - K[i][1]) * e; break; }
      if (tt >= K[0][0]) { if (L && L.scrollTo) L.scrollTo(v, { immediate: true, force: true }); else window.scrollTo(0, v); }
      if (tt < end + 1) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  };
  const wait = () => (Date.now() - T0 > measureAt * 1000 ? start() : setTimeout(wait, 50));
  wait();
}, T0, cfg.sections, cfg.introSeconds, MEASURE_AT, END);

// Cursor: follow the plan in real time; each hover's rect is measured when its glide starts.
const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, r: r.right, t: r.top, b: r.bottom }; }, sel);
const queue = cfg.hovers.map((hv, i) => ({ hv, i })).sort((p, q) => p.hv.startAt - q.hv.startAt);
const warnings = [];
let q = 0;
for (;;) {
  const t = (Date.now() - T0) / 1000; if (t >= END) break;
  while (q < queue.length && t >= queue[q].hv.startAt) {
    const { hv, i } = queue[q++];
    RECTS.hovers[i] = await rect(hv.selector);
    if (!RECTS.hovers[i]) warnings.push(`hover ${hv.selector} not found at ${hv.startAt} s; no glide there`);
    else if (RECTS.hovers[i].b < 0 || RECTS.hovers[i].t > VH) warnings.push(`hover ${hv.selector} is off screen at ${hv.startAt} s; check the section holds`);
    plan = planFor(RECTS, cfg);
  }
  const [x, y] = plan.at(t);
  if (Math.abs(x - mx) + Math.abs(y - my) > 0.05) { mx = x; my = y; await page.mouse.move(mx, my); }
  await sleep(14);
}
await c.send('Page.stopScreencast');
const log = await page.evaluate(() => ({ log: window.__log, ev: window.__ev, K: window.__K, warn: window.__warn || [], lenis: !!window.lenis }));
if (!log.K) { console.error(`The scroll timeline never started (the page took longer than ${MEASURE_AT} s?). Raise introSeconds.`); await b.close(); process.exit(1); }
warnings.unshift(...log.warn);
const OUT = path.resolve(process.env.OUTDIR || 'take'); fs.rmSync(path.join(OUT, 'desk'), { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, 'desk'), { recursive: true });
const base = T0 / 1000;
const list = frames.filter((f) => f.ts >= base).map((f, i) => { const fn = path.join(OUT, 'desk', String(i).padStart(5, '0') + '.jpg'); fs.writeFileSync(fn, Buffer.from(f.data, 'base64')); return { t: +(f.ts - base).toFixed(4), f: fn }; });
fs.writeFileSync(path.join(OUT, 'desk.json'), JSON.stringify({ frames: list, log: log.log.map((r) => ({ ...r, t: +((r.t / 1000) - base).toFixed(4) })), ev: log.ev.map((r) => ({ ...r, t: +((r.t / 1000) - base).toFixed(4) })), K: log.K, rects: RECTS, warnings, lenis: log.lenis, vw: VW, vh: VH, end: END }));
for (const w of warnings) console.log('warning:', w);
const span = list.length ? list.at(-1).t : 0;
console.log('frames', list.length, 'span', span, 'fps', span ? (list.length / span).toFixed(1) : 0, 'lenis', log.lenis, 'page errors', errs.length, errs[0] || '');
await b.close();
process.exit(0);
