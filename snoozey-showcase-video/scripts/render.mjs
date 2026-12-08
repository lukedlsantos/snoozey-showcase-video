// render.mjs: the edit. Decides which frames to capture, previews the cut, and renders the film.
//
// Usage (from your working folder):
//   node <skill>/scripts/render.mjs needr               write vt-need.json: every capture the edit needs
//   node <skill>/scripts/render.mjs preview [t1 t2 …]   contact sheet preview-sheet.jpg (default: every 3 s)
//   node <skill>/scripts/render.mjs full                4K 60 fps <NAME>-4k.mp4, then a 1080p lanczos copy
//   node <skill>/scripts/render.mjs --check             check the config and print the edit's length
//   node <skill>/scripts/render.mjs --help
//
// Env: CONFIG, NAME (output name, default "showcase"), FFMPEG (default: ffmpeg on PATH), CHROME_PATH.
// Reads the config's "shots" (or the default edit built from "sections" and "hovers"), take/desk.json,
// vt/full*.json and vt/phone.json. `full` runs a long time: start it in the background.
//
// Each desktop shot maps video time v (plus its "off") to a capture time v + O on the exact 1/60 s grid,
// and to a take time r(v) + ro that drives only the scroll and the cursor. Frames are picked by nearest
// time, never by floor. The stage (stage.html) is 1920x1080 at 2x, so the 4K frames come out 3840x2160.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { execFileSync, spawnSync } from 'node:child_process';
import { hexToRgb, loadConfig, X_FADE } from './config.mjs';
import { cio as io, fail, ffmpegBin, helpIfAsked, loadHarness, readJSON } from './lib.mjs';
import { planFor } from './plan.mjs';

helpIfAsked(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FPS = 60; const mode = process.argv[2] || 'full';
if (!['needr', 'preview', 'full', '--check'].includes(mode)) fail(`Unknown mode "${mode}". Use needr, preview, full or --check (--help for more).`);
const cfg = loadConfig({ quiet: mode !== '--check' && mode !== 'needr' });
const shots = cfg.shots, T = cfg.duration, X = X_FADE;
if (mode === '--check') {
  console.log(`config OK (${cfg.file}); edit from ${cfg.shotsFrom}: ${shots.length} shots, ${T.toFixed(1)} s, take ${cfg.timeline.end.toFixed(1)} s`);
  process.exit(0);
}

const rmap = (m, v) => { if (v <= m[0][0]) return m[0][1]; for (let i = 0; i < m.length - 1; i++) if (v <= m[i + 1][0]) return lerp(m[i][1], m[i + 1][1], (v - m[i][0]) / (m[i + 1][0] - m[i][0])); return m.at(-1)[1]; };
const lerp = (a, b, t) => a + (b - a) * t;
const takeTime = (s, v) => rmap(s.r, v) + (s.ro || 0);

// Capture frames sit on a whole 1/60 s grid of the capture clock (k = frame number): capture time = video
// time + O for each shot, and the shot's take time (r map, incl. any slow motion) only drives scroll and mouse.
if (mode === 'needr') {
  const need = new Map(), ph = new Map(), speed = cfg.phone.scrollSpeed;
  for (let i = 0; i < Math.round(T * FPS); i++) { const v0 = i / FPS;
    for (const s of shots) { const v = v0 + (s.off || 0); if (v < s.a || v > s.b) continue;
      if (s.el === 'P') { const p0 = (s.ph || [1, 1])[0], pt = p0 + (v - s.a); ph.set(Math.round(pt * 60), +(p0 + (v - s.a) * speed).toFixed(5)); continue; }
      const k = Math.round((v0 + s.O) * 60), o = +takeTime(s, v).toFixed(5);
      if (need.has(k) && Math.abs(need.get(k) - o) > 1e-3) console.error(`warning: two shots need capture frame ${k} at different take times; space their O offsets more than the ${X} s crossfade apart`);
      need.set(k, o); } }
  const R = [...need].sort((x, y) => x[0] - y[0]).map(([k, o]) => ({ k, o })), P = [...ph].sort((x, y) => x[0] - y[0]).map(([k, o]) => ({ k, o }));
  fs.writeFileSync('vt-need.json', JSON.stringify({ desk: R, phone: P }));
  console.log('desk', R.length, 'frames, capture span', R.length ? `${(R[0].k / 60).toFixed(2)}-${(R.at(-1).k / 60).toFixed(2)} s` : '-', '| phone', P.length, 'frames | video', T.toFixed(2), 's');
  process.exit(0);
}

const D5 = readJSON(path.join('take', 'desk.json'), 'Run `node <skill>/scripts/record.mjs` first.');
if (!fs.existsSync('vt')) fail('vt/ is missing. Run `sh <skill>/scripts/capture-all.sh` first.');
const loadFull = () => { const out = []; for (const f of fs.readdirSync('vt').filter((f) => /^full\d+\.json$/.test(f))) out.push(...JSON.parse(fs.readFileSync(path.join('vt', f), 'utf8')).frames); return out.sort((x, y) => x.t - y.t); };
const deskF = loadFull();
const phoneF = shots.some((s) => s.el === 'P') ? readJSON(path.join('vt', 'phone.json'), 'Run `node <skill>/scripts/capture.mjs phone`.').frames : [];
if (!deskF.length) fail('No desktop frames in vt/. Run capture-all.sh and check the vt*.log files.');
const pick = (a, t) => { let lo = 0, hi = a.length - 1; if (t <= a[0].t) return a[0].f; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (a[m].t <= t) lo = m; else hi = m - 1; } const n = a[lo + 1]; return (n && n.t - t < t - a[lo].t) ? n.f : a[lo].f; };
const near = (arr, t) => { let lo = 0, hi = arr.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (arr[m].t <= t) lo = m; else hi = m - 1; } return lo; };
const avg = (key, t, w, LG) => { if (!LG.length) return null; let sx = 0, sy = 0, n = 0; for (let i = near(LG, t - w); i < LG.length && LG[i].t <= t + w; i++) { const v = LG[i][key]; if (v) { sx += v[0]; sy += v[1]; n++; } } return n ? [sx / n, sy / n] : null; };
const PLAN = planFor(D5.rects, cfg);
const HOV = (D5.rects && D5.rects.hovers) || [];
const WATCHLOG = deskF.filter((f) => f.S).map((f) => ({ t: f.o, S: f.S })).sort((x, y) => x.t - y.t);

// Camera. Keys are {s, x, y, rx, ry, rz} plus an optional focus: [x, y] viewport px, "center" or "hover:N".
const VW = cfg.viewport.width, VH = cfg.viewport.height, WIN = 1600, K = WIN / VW, CH = Math.round(WIN * VH / VW);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const F = (px, py, s, extra = {}) => ({ ...extra, x: -s * (px - VW / 2) * K, y: -s * (py - VH / 2) * K, s });   // centre viewport point (px, py)
const resolve = (k) => {
  if (k.focus === undefined) return k;
  const { focus, ...rest } = k, s = rest.s ?? 1;
  let p = focus === 'center' ? [VW / 2, VH / 2] : Array.isArray(focus) ? focus : null;
  if (!p) { const R = HOV[+String(focus).slice(6)]; p = R ? [R.x, R.y] : [VW / 2, VH / 2]; }
  return F(p[0], p[1], s, rest);
};
const mix = (A, B, t) => { const o = {}; for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) o[k] = lerp(A[k] ?? (k === 's' ? 1 : 0), B[k] ?? (k === 's' ? 1 : 0), t); return o; };
const keys = (ks, v) => { if (v <= ks[0][0]) return ks[0][1]; for (let i = 0; i < ks.length - 1; i++) if (v < ks[i + 1][0]) return mix(ks[i][1], ks[i + 1][1], io((v - ks[i][0]) / (ks[i + 1][0] - ks[i][0]))); return ks.at(-1)[1]; };
const smk = (ks, v) => { const n = ks.length; if (v <= ks[0][0]) return ks[0][1]; if (v >= ks[n - 1][0]) return ks[n - 1][1];
  let i = 0; while (v > ks[i + 1][0]) i++; const A = ks[i], B = ks[i + 1], hh = B[0] - A[0], u = (v - A[0]) / hh, u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2; const o = {};
  const val = (k, j) => ks[j][1][k] ?? (k === 's' ? 1 : 0); const tg = (k, j) => (j === 0 || j === n - 1) ? 0 : (val(k, j + 1) - val(k, j - 1)) / (ks[j + 1][0] - ks[j - 1][0]);
  for (const k of new Set([...Object.keys(A[1]), ...Object.keys(B[1])])) o[k] = h00 * val(k, i) + h10 * hh * tg(k, i) + h01 * val(k, i + 1) + h11 * hh * tg(k, i + 1);
  return o; };
for (const s of shots) s._cam = s.cam.map(([t, k]) => [t, resolve(k)]);
const camAt = (s, v, r) => {
  const base = (s.interp === 'smooth' ? smk : keys)(s._cam, v);
  if (!s.follow || !cfg.watch) return base;
  // Follow the watched element, then blend into the shot's own keys from `until` over `blend` seconds.
  const fo = s.follow, fs_ = fo.s ?? 2.5, S = avg('S', r, 0.25, WATCHLOG) || [VW / 2, VH / 2];
  const fol = F(S[0], clamp(S[1], 1080 / (2 * fs_ * K), VH - 1080 / (2 * fs_ * K)), fs_, { rx: fo.rx ?? 4, ry: fo.ry ?? 8 });
  return mix(fol, base, io(clamp((v - fo.until) / (fo.blend ?? 1.3), 0, 1)));
};

const h = await loadHarness();
const FF = mode === 'full' ? ffmpegBin() : null;
if (mode === 'preview') {
  const py = spawnSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' });
  if (py.error || py.status !== 0) fail('The preview sheet needs Python 3 with Pillow: python3 -m pip install Pillow');
}
const b = await h.launch({ args: ['--allow-file-access-from-files'] });
const page = await b.newPage();
await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 2 });
await page.goto(pathToFileURL(path.join(HERE, 'stage.html')).href);
await page.evaluate((rgb, ch) => { const r = document.documentElement.style; r.setProperty('--accent', rgb); r.setProperty('--content-h', ch + 'px'); r.setProperty('--win-top', (-(ch + 40) / 2 - 20) + 'px'); }, hexToRgb(cfg.accent).join(','), CH);
const OUT = path.resolve(mode === 'full' ? 'frames' : 'preview'); fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const args = process.argv.slice(3).map(Number).filter((n) => isFinite(n));
const times = mode === 'full' ? Array.from({ length: Math.round(T * FPS) }, (_, i) => i / FPS) : (args.length ? args : Array.from({ length: Math.floor(T / 3) + 1 }, (_, i) => i * 3));
const cam = (c) => `translate3d(${(c.x || 0).toFixed(1)}px,${(c.y || 0).toFixed(1)}px,0) rotateX(${(c.rx || 0).toFixed(2)}deg) rotateY(${(c.ry || 0).toFixed(2)}deg) rotateZ(${(c.rz || 0).toFixed(2)}deg) scale(${(c.s ?? 1).toFixed(4)})`;
let n = 0;
for (const v of times) {
  const st = { fade: v < 0.5 ? 1 - v / 0.5 : v > T - 1.0 ? (v - (T - 1.0)) / 1.0 : 0, gx: 40 + 30 * Math.sin(v * 0.12), gy: 35 + 15 * Math.cos(v * 0.09), gr: [(v * 997) % 300, (v * 613) % 300], L: {}, ghost: null };
  for (const s of shots) {
    const v0 = v; { const v = v0 + (s.off || 0);
      if (v < s.a || v > s.b) continue;
      const op = Math.max(0, Math.min(1, s.a === 0 ? 1 : (v - s.a) / X, s.keep ? 1 : (s.b - v) / X, s.b >= T ? 1 : 9));
      const opac = s.b >= T ? Math.min(1, s.a === 0 ? 1 : (v - s.a) / X) : op;
      if (s.el === 'P') {
        const ph = s.ph || [1, 1], pt = ph[0] + (v - s.a) * ph[1];
        st.L.P = { op: opac, tr: cam(camAt(s, v, 0)), src: pathToFileURL(pick(phoneF, pt)).href };
        st.ghost = { op: opac, src: pathToFileURL(pick(deskF, 2 + (v - s.a))).href };
        continue;
      }
      const r = takeTime(s, v), m = PLAN.at(r), cur = s.cur || [99, 99];
      const curOp = clamp((v - cur[0]) / 0.5, 0, 1) * clamp((cur[1] + 0.3 - v) / 0.3, 0, 1);
      st.L[s.el] = { op: opac, tr: cam(camAt(s, v, r)), src: pathToFileURL(pick(deskF, Math.round((v0 + s.O) * 60) / 60)).href, cx: m[0] * K, cy: m[1] * K, ct: PLAN.handAt(r, m) ? 'hand' : 'arrow', co: curOp };
    }
  }
  await page.evaluate(async (st) => {
    const jobs = [];
    const setImg = (im, src) => { if (im.dataset.s !== src) { im.dataset.s = src; im.src = src; jobs.push(im.decode().catch(() => {})); } };
    for (const id of ['A', 'B', 'P']) { const el = document.getElementById(id), L = st.L[id];
      if (!L) { el.style.opacity = 0; continue; }
      el.style.opacity = L.op; el.querySelector('.cam').style.transform = L.tr;
      setImg(el.querySelector(id === 'P' ? '.scr img' : 'img.f'), L.src);
      if (id !== 'P') {
        const c = el.querySelector('.cur'); c.style.opacity = L.co; c.style.transform = `translate(${L.cx}px,${L.cy}px)`;
        for (const k of ['arrow', 'hand']) c.querySelector('.' + k).style.display = L.ct === k ? 'block' : 'none';
      }
    }
    const gh = document.getElementById('ghost'); if (st.ghost) { gh.style.opacity = st.ghost.op; setImg(gh.querySelector('img'), st.ghost.src); } else gh.style.opacity = 0;
    document.getElementById('fade').style.opacity = st.fade;
    const bg = document.getElementById('bg').style; bg.setProperty('--gx', st.gx + '%'); bg.setProperty('--gy', st.gy + '%');
    document.getElementById('grain').style.transform = `translate(${-st.gr[0]}px,${-st.gr[1]}px)`;
    await Promise.all(jobs); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, st);
  await page.screenshot({ path: path.join(OUT, String(n++).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 93 });
  if (mode === 'full' && n % 600 === 0) console.log('frame', n, '/', times.length);
}
await b.close();
if (mode === 'full') {
  const name = process.env.NAME || 'showcase', k4 = name + '-4k.mp4', hd = name + '-1080p.mp4';
  execFileSync(FF, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(OUT, '%05d.jpg'), '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', k4], { stdio: 'inherit' });
  execFileSync(FF, ['-y', '-loglevel', 'error', '-i', k4, '-vf', 'scale=1920:1080:flags=lanczos', '-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', hd], { stdio: 'inherit' });
  console.log('done', path.resolve(k4), path.resolve(hd));
} else {
  const sheet = `
import sys, os, json
from PIL import Image, ImageDraw
out, ts, dest = sys.argv[1], json.loads(sys.argv[2]), sys.argv[3]
fs = sorted(os.listdir(out)); W, H, C = 480, 270, 4
s = Image.new('RGB', (W * C, H * ((len(fs) + C - 1) // C)))
for i, f in enumerate(fs):
    im = Image.open(os.path.join(out, f)).resize((W, H)); ImageDraw.Draw(im).text((5, 4), str(ts[i]), fill='yellow'); s.paste(im, ((i % C) * W, (i // C) * H))
s.save(dest, quality=82)`;
  execFileSync('python3', ['-c', sheet, OUT, JSON.stringify(times), 'preview-sheet.jpg'], { stdio: 'inherit' });
  console.log('preview', path.resolve('preview-sheet.jpg'), times.length, 'frames');
}
process.exit(0);
