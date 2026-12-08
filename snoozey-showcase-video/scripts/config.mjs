// config.mjs: reads, checks and completes showcase.config.json for every script in this folder.
//
// The config is read from ./showcase.config.json in the working folder, or from the path in CONFIG.
// The env var URL, when set, overrides the config's url. The schema is documented in
// ../references/config.md, and validate-config.mjs checks a file without launching a browser.
//
// Exports: loadConfig(), validate(raw), timeline(cfg), defaultShots(cfg), hexToRgb(hex), BUILTIN_HIDE.
import fs from 'node:fs';
import path from 'node:path';

// The kit's own review tool uses these classes; they are always hidden in the film.
export const BUILTIN_HIDE = ['.rv-layer', '.rv-panel', '.rv-toggle'];
const EASES = ['io', 'sine', 'lin'];
const CAM_KEYS = ['s', 'x', 'y', 'rx', 'ry', 'rz'];
export const X_FADE = 0.5;   // crossfade between shots, seconds

const DEFAULTS = {
  viewport: { width: 1440, height: 810, dpr: 2 },
  introSeconds: 9.6,
  blur: [],
  hide: [],
  accent: '#c8784a',
  phone: { startOffsetSeconds: 8, scrollSeconds: 26, scrollSpeed: 1.5, shotSeconds: 7, width: 390, height: 844 },
  watch: null,
  tailSeconds: 1.5,
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function hexToRgb(hex) {
  let h = String(hex).replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Check a parsed config. Returns { errors: [], warnings: [], config } with defaults filled in. */
export function validate(raw, { env = process.env } = {}) {
  const errors = [], warnings = [];
  const err = (m) => errors.push(m), warn = (m) => warnings.push(m);
  if (!isObj(raw)) return { errors: ['the config must be a JSON object'], warnings, config: null };
  const known = ['$schema', '$comment', 'url', 'viewport', 'introSeconds', 'sections', 'hovers', 'blur', 'hide', 'accent', 'phone', 'shots', 'watch', 'duration', 'tailSeconds'];
  for (const k of Object.keys(raw)) if (!known.includes(k)) warn(`unknown key "${k}" is ignored`);

  const cfg = { ...DEFAULTS, ...raw };
  cfg.url = env.URL || raw.url || null;
  if (cfg.url && !/^(https?|file):\/\//.test(cfg.url)) err(`url must start with http://, https:// or file:// (got "${cfg.url}")`);

  cfg.viewport = { ...DEFAULTS.viewport, ...(isObj(raw.viewport) ? raw.viewport : {}) };
  if (raw.viewport !== undefined && !isObj(raw.viewport)) err('viewport must be an object like {"width":1440,"height":810,"dpr":2}');
  for (const k of ['width', 'height', 'dpr']) if (!isNum(cfg.viewport[k]) || cfg.viewport[k] <= 0) err(`viewport.${k} must be a positive number`);

  if (!isNum(cfg.introSeconds) || cfg.introSeconds < 1) err('introSeconds must be a number of seconds, 1 or more');
  if (!isNum(cfg.tailSeconds) || cfg.tailSeconds < 0) err('tailSeconds must be 0 or more');

  if (!Array.isArray(raw.sections) || raw.sections.length === 0) err('sections must be a non-empty list of {selector, scroll, hold, ease}');
  else cfg.sections = raw.sections.map((s, i) => {
    const at = `sections[${i}]`;
    if (!isObj(s)) { err(`${at} must be an object`); return s; }
    const o = { ease: 'sine', align: 'top', offset: 0, ...s };
    if (!isStr(o.selector)) err(`${at}.selector must be a CSS selector, or "@bottom" for the end of the page`);
    if (!isNum(o.scroll) || o.scroll <= 0) err(`${at}.scroll must be the scroll time in seconds (more than 0)`);
    if (!isNum(o.hold) || o.hold < 0) err(`${at}.hold must be the hold time in seconds (0 or more)`);
    if (!EASES.includes(o.ease)) err(`${at}.ease must be one of ${EASES.join(', ')}`);
    if (!['top', 'center', 'end'].includes(o.align)) err(`${at}.align must be top, center or end`);
    if (!isNum(o.offset)) err(`${at}.offset must be a number of pixels`);
    if (isNum(o.scroll) && o.scroll < 1.5 && o.ease !== 'lin') warn(`${at}: a ${o.scroll} s scroll is fast; about 3 s per page reads calmly`);
    return o;
  });

  if (raw.hovers !== undefined && !Array.isArray(raw.hovers)) err('hovers must be a list');
  cfg.hovers = (Array.isArray(raw.hovers) ? raw.hovers : []).map((hv, i) => {
    const at = `hovers[${i}]`;
    if (!isObj(hv)) { err(`${at} must be an object`); return hv; }
    const o = { glideSeconds: 1.6, holdSeconds: 3.5, offset: [0, 0], ...hv };
    if (!isStr(o.selector)) err(`${at}.selector must be a CSS selector`);
    if (!isNum(o.startAt) || o.startAt < 0) err(`${at}.startAt must be the take time in seconds when the glide starts`);
    if (!isNum(o.glideSeconds) || o.glideSeconds <= 0) err(`${at}.glideSeconds must be more than 0`);
    if (!isNum(o.holdSeconds) || o.holdSeconds < 0) err(`${at}.holdSeconds must be 0 or more`);
    if (!Array.isArray(o.offset) || o.offset.length !== 2 || !o.offset.every(isNum)) err(`${at}.offset must be [dx, dy] in pixels`);
    return o;
  });

  for (const k of ['blur', 'hide']) {
    if (!Array.isArray(cfg[k]) || !cfg[k].every(isStr)) err(`${k} must be a list of CSS selectors`);
  }
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(cfg.accent))) err('accent must be a hex colour like "#c8784a"');
  if (cfg.watch !== null && !isStr(cfg.watch)) err('watch must be a CSS selector or null');

  if (raw.phone !== undefined && !isObj(raw.phone)) err('phone must be an object');
  cfg.phone = { ...DEFAULTS.phone, ...(isObj(raw.phone) ? raw.phone : {}) };
  for (const k of Object.keys(DEFAULTS.phone)) if (!isNum(cfg.phone[k]) || cfg.phone[k] <= 0) err(`phone.${k} must be a positive number`);

  if (raw.duration !== undefined && (!isNum(raw.duration) || raw.duration <= 1)) err('duration must be the video length in seconds');

  if (errors.length) return { errors, warnings, config: null };

  // Hovers should land during a hold, or the rect measured at startAt moves away under the cursor.
  const tl = timeline(cfg);
  cfg.hovers.forEach((hv, i) => {
    const end = hv.startAt + hv.glideSeconds + hv.holdSeconds;
    const inHold = tl.sections.some((s) => hv.startAt >= s.arrive - 1e-6 && end <= s.holdEnd + 1e-6);
    if (!inHold) warn(`hovers[${i}] (${hv.startAt}-${end.toFixed(2)} s) is not inside one section's hold; holds are ${tl.sections.map((s) => `${s.arrive.toFixed(1)}-${s.holdEnd.toFixed(1)}`).join(', ')}`);
    if (hv.holdSeconds < 3) warn(`hovers[${i}]: hold about 3.5 s after the cursor lands`);
  });

  if (raw.shots !== undefined) {
    if (!Array.isArray(raw.shots) || raw.shots.length === 0) err('shots must be a non-empty list, or left out for the default edit');
    else raw.shots.forEach((s, i) => checkShot(s, i, cfg, err, warn));
    cfg.shots = raw.shots;
    cfg.shotsFrom = 'config';
  } else {
    cfg.shots = defaultShots(cfg);
    cfg.shotsFrom = 'default';
  }
  if (errors.length) return { errors, warnings, config: null };
  cfg.duration = isNum(raw.duration) ? raw.duration : Math.max(...cfg.shots.map((s) => s.b - (s.off || 0)));
  cfg.hideAll = [...BUILTIN_HIDE, ...cfg.hide];
  cfg.timeline = tl;
  return { errors, warnings, config: cfg };
}

function checkShot(s, i, cfg, err, warn) {
  const at = `shots[${i}]`;
  if (!isObj(s)) return err(`${at} must be an object`);
  if (!['A', 'B', 'P'].includes(s.el)) err(`${at}.el must be "A" or "B" (desktop layers, alternate them for crossfades) or "P" (phone)`);
  if (!isNum(s.a) || !isNum(s.b) || s.b <= s.a) err(`${at}: a and b must be numbers with b > a (the shot's window in video time)`);
  for (const k of ['off', 'ro', 'O']) if (s[k] !== undefined && !isNum(s[k])) err(`${at}.${k} must be a number`);
  if (s.el !== 'P') {
    if (!isNum(s.O) || s.O < 0) err(`${at}.O (capture offset, seconds) is required for desktop shots and must be 0 or more`);
    if (!Array.isArray(s.r) || s.r.length < 2 || !s.r.every((p) => Array.isArray(p) && p.length === 2 && p.every(isNum))) err(`${at}.r must be at least two [videoTime, takeTime] pairs`);
    if (s.cur !== undefined && !(Array.isArray(s.cur) && s.cur.length === 2 && s.cur.every(isNum))) err(`${at}.cur must be [showAt, hideAt] in video time`);
  } else if (s.ph !== undefined && !(Array.isArray(s.ph) && s.ph.length === 2 && s.ph.every(isNum))) err(`${at}.ph must be [phoneStartTime, speed]`);
  if (s.interp !== undefined && !['ease', 'smooth'].includes(s.interp)) err(`${at}.interp must be "ease" or "smooth"`);
  if (!Array.isArray(s.cam) || s.cam.length === 0) return err(`${at}.cam must be a list of [videoTime, {s, x, y, rx, ry, rz, focus}] keys`);
  s.cam.forEach((k, j) => {
    if (!Array.isArray(k) || k.length !== 2 || !isNum(k[0]) || !isObj(k[1])) return err(`${at}.cam[${j}] must be [videoTime, {…}]`);
    for (const [name, v] of Object.entries(k[1])) {
      if (name === 'focus') {
        const ok = (Array.isArray(v) && v.length === 2 && v.every(isNum)) || v === 'center' || (typeof v === 'string' && /^hover:\d+$/.test(v) && +v.slice(6) < cfg.hovers.length);
        if (!ok) err(`${at}.cam[${j}].focus must be [x, y] viewport pixels, "center" or "hover:N" for an existing hover`);
      } else if (!CAM_KEYS.includes(name)) err(`${at}.cam[${j}] has unknown key "${name}" (use ${CAM_KEYS.join(', ')}, focus)`);
      else if (!isNum(v)) err(`${at}.cam[${j}].${name} must be a number`);
    }
    if (j > 0 && k[0] < s.cam[j - 1][0]) err(`${at}.cam keys must be in time order`);
  });
  if (s.follow !== undefined) {
    if (!isObj(s.follow) || !isNum(s.follow.until)) err(`${at}.follow must be {until, blend, s, rx, ry}`);
    if (!cfg.watch) warn(`${at}.follow needs "watch" set to the element to follow; it is ignored`);
  }
}

/** Take times computed from the config alone: when each section's scroll starts, arrives and its hold ends. */
export function timeline(cfg) {
  let t = cfg.introSeconds;
  const sections = cfg.sections.map((s, i) => {
    const scrollStart = t, arrive = t + s.scroll, holdEnd = arrive + s.hold; t = holdEnd;
    return { i, selector: s.selector, scrollStart, arrive, holdEnd };
  });
  const hoverEnd = Math.max(0, ...cfg.hovers.map((h) => h.startAt + h.glideSeconds + h.holdSeconds + 0.9));
  return { intro: cfg.introSeconds, sections, end: Math.max(t, hoverEnd) + cfg.tailSeconds };
}

const r2 = (v) => Math.round(v * 1000) / 1000;
const CAM_PRESETS = [
  // tilt in from a low angle
  (a, b) => [[a, { s: 0.8, x: 40, y: 40, rx: 32, ry: 0, rz: -12 }], [a + 1.7, { s: 1.0, rx: 9, ry: -7, rz: -2 }], [b, { s: 1.13, x: -30, y: 10, rx: 4, ry: -11 }]],
  // side angle, drifting round
  (a, b) => [[a, { s: 0.95, x: -120, ry: 20, rx: 4 }], [b, { s: 1.05, x: -40, ry: 12, rx: 3 }]],
  // straight push in
  (a, b) => [[a, { s: 1.0, rx: 8, ry: -6 }], [a + 2.8, { focus: 'center', s: 1.12, rx: 3 }], [b, { focus: 'center', s: 1.22, ry: 4 }]],
];

/**
 * The default edit, used when the config has no "shots": the hero, the sections in groups of about
 * 10-14 s (one shot each, alternating the A/B layers), the phone before the last group, and a closing
 * push in. Each hover inside a group gets a push to the hovered element and a hold.
 * Print it with `node validate-config.mjs --shots` to start a custom edit from it.
 */
export function defaultShots(cfg) {
  const tl = timeline(cfg), X = X_FADE, shots = [];
  const heroEnd = Math.max(3, tl.intro - 0.2);
  const hk = (f) => r2(heroEnd * f);   // hero keys scale with the intro (a 9.4 s hero gives 0, 1.7, 2.5, 6)
  shots.push({ el: 'A', a: 0, b: r2(heroEnd), O: r2(23 / 60), r: [[0, 0.6], [hk(0.64), r2(heroEnd * 0.64 + 0.15)], [r2(heroEnd), r2(heroEnd + 0.15)]], cur: [99, 99],
    cam: [[0, { s: 0.9 }], [hk(0.18), { s: 0.95 }], [hk(0.27), { s: 1.2 }], [hk(0.64), { s: 1.23 }], [r2(heroEnd), { s: 1.24 }]] });

  // Group sections into beats of about 10 s or more (shorter on short pages, so there are at least two
  // beats and the phone can sit between them).
  const total = tl.sections.length ? tl.sections.at(-1).holdEnd - tl.intro : 0, beat = Math.max(5, Math.min(10, total / 3));
  const groups = []; let cur = null;
  for (const s of tl.sections) {
    if (!cur) cur = { t0: s.scrollStart, t1: s.holdEnd, n: 0 };
    cur.t1 = s.holdEnd; cur.n++;
    if (cur.t1 - cur.t0 >= beat) { groups.push(cur); cur = null; }
  }
  if (cur) { if (groups.length && cur.t1 - cur.t0 < beat / 2) groups.at(-1).t1 = cur.t1; else groups.push(cur); }
  // Make sure a hover never straddles two groups: stretch the group that holds its start.
  for (const hv of cfg.hovers) {
    const end = hv.startAt + hv.glideSeconds + hv.holdSeconds + 0.9;
    const gi = groups.findIndex((g) => hv.startAt >= g.t0 && hv.startAt < g.t1);
    if (gi >= 0 && end > groups[gi].t1 && groups[gi + 1]) { groups[gi].t1 = Math.min(end, groups[gi + 1].t1 - 2); groups[gi + 1].t0 = groups[gi].t1; }
  }

  let v = heroEnd, O = 23 / 60, layer = 'B', preset = 0;
  const phoneAt = Math.max(1, groups.length - 1);
  groups.forEach((g, gi) => {
    if (gi === phoneAt) {
      const a = v - X, b = a + cfg.phone.shotSeconds;
      shots.push({ el: 'P', a: r2(a), b: r2(b), ph: [1.0, 1.0], cam: [[r2(a), { s: 1, x: 200, y: 20, rx: 8, ry: -28, rz: 4 }], [r2(b), { s: 1.06, x: -150, y: 0, rx: 4, ry: 22, rz: -2 }]] });
      v = b;
    }
    const last = gi === groups.length - 1;
    const a = v - X, tStart = g.t0 - X, b = a + (g.t1 - tStart) + (last ? 0.8 : 0);
    const toV = (t) => a + (t - tStart);
    O += 0.6;
    let cam, interp = 'ease';
    if (last) cam = [[a, { s: 0.92, rx: 14 }], [a + 3.2, { s: 1.0, rx: 5 }], [b - 2, { focus: 'center', s: 1.28 }], [b, { focus: 'center', s: 1.38 }]];
    else cam = CAM_PRESETS[preset++ % CAM_PRESETS.length](a, b);
    const hovers = cfg.hovers.map((hv, i) => ({ ...hv, i })).filter((hv) => hv.startAt >= g.t0 && hv.startAt < g.t1);
    if (hovers.length) {
      interp = 'smooth';
      const keys = cam.filter(([t]) => t <= toV(hovers[0].startAt));
      for (const hv of hovers) {
        const land = toV(hv.startAt + hv.glideSeconds), hold = toV(hv.startAt + hv.glideSeconds + hv.holdSeconds);
        keys.push([toV(hv.startAt) + 0.2, { focus: 'center', s: 1.13, rx: 3, ry: -3 }]);
        keys.push([land, { focus: `hover:${hv.i}`, s: 1.68, rx: 2, ry: -3 }]);
        keys.push([Math.min(hold, b), { focus: `hover:${hv.i}`, s: 1.8, rx: 2, ry: -3 }]);
      }
      const after = keys.at(-1)[0];
      if (last && b - after > 2.5) keys.push([after + 1.2, { focus: 'center', s: 1.15, rx: 5 }], [b, { focus: 'center', s: 1.32 }]);
      else if (after < b - 0.6) keys.push([b, { focus: 'center', s: 1.15, rx: 3, ry: -6 }]);
      cam = keys.sort((p, q) => p[0] - q[0]).filter((k, j, arr) => j === 0 || k[0] - arr[j - 1][0] > 0.05);
    }
    cam = cam.filter(([t]) => t >= a - 1e-6 && t <= b + 1e-6).sort((p, q) => p[0] - q[0])
      .filter((k, j, arr) => j === 0 || k[0] - arr[j - 1][0] > 0.05).map(([t, k]) => [r2(t), k]);
    shots.push({ el: layer, a: r2(a), b: r2(b), O: r2(O), r: [[r2(a), r2(tStart)], [r2(b), r2(tStart + (b - a))]], cur: [r2(a + 1), 99], interp, cam });
    layer = layer === 'A' ? 'B' : 'A';
    v = b;
  });
  return shots;
}

/** Read and check the config, or print why it can't be used and exit. */
export function loadConfig({ needUrl = false, quiet = false } = {}) {
  const file = path.resolve(process.env.CONFIG || 'showcase.config.json');
  if (!fs.existsSync(file)) {
    console.error(`No config at ${file}.\nCopy showcase.config.example.json from the skill folder to showcase.config.json in your working folder, or set CONFIG=path/to/config.json.`);
    process.exit(2);
  }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { console.error(`${file} is not valid JSON: ${e.message}`); process.exit(2); }
  const { errors, warnings, config } = validate(raw);
  if (!quiet) for (const w of warnings) console.error('warning:', w);
  if (errors.length) { console.error(`${file} has problems:\n- ${errors.join('\n- ')}`); process.exit(2); }
  if (needUrl && !config.url) { console.error('No site URL. Set "url" in the config or URL=http://127.0.0.1:8765/ in the environment.'); process.exit(2); }
  config.file = file;
  return config;
}
