// harness.mjs: headless Chrome helpers for a website QA run (puppeteer-core + the Chrome already on your machine). Any site.
//
//   import * as h from './harness.mjs';
//   const browser = await h.launch();
//   const { page, logs, ready } = await h.open(browser, 'https://example.com/', 'desktop');
//   await h.jumpTo(page, await h.sectionY(page, 'main h2'));
//   await h.shot(page, `${RUN}/raw/home__desktop__02-features.png`);
//   await h.shot(page, `${RUN}/annotated/F007__home__desktop__features.png`, {
//     annotate: [{ n: 7, target: 'main h2', sev: 'minor', label: 'Last line is one word' }],
//   });
//   await browser.close();
//
// Why these helpers exist (learned on animation-heavy sites; harmless on plain ones):
// - Loaders and intros lock scrolling, then keep revealing content. waitReady() waits for fonts, the
//   scroll unlock, a quiet network and a layout that has stopped moving, and reports how long that took.
// - Screenshots are viewport-only (captureBeyondViewport: false). Full-page captures resize the viewport,
//   which re-runs scroll-driven layout (GSAP ScrollTrigger pins, sticky stacks, 100vh heroes): they lie.
// - Smooth-scroll libraries animate wheel input. jumpTo() scrolls natively (deterministic, for stills);
//   wheelTo() scrolls like a person (for watching scroll-driven motion). Both settle afterwards.
// - Hidden/background tabs pause requestAnimationFrame, so JS animation stalls there. Headless doesn't.
// - A mailto:/tel: navigation from headless Chrome on a Mac really opens Mail.app / FaceTime. open()
//   guards against it by default (see guard() and qa.external()).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer, { PredefinedNetworkConditions } from 'puppeteer-core';
import { PNG } from 'pngjs';

/**
 * Find a Chrome or Chromium to drive. Order: CHROME_PATH, then the usual install locations for macOS, Linux and
 * Windows, then `google-chrome` / `chromium` on PATH. Throws a clear message when none is found.
 */
export function findChrome() {
  const env = process.env.CHROME_PATH;
  if (env) {
    if (fs.existsSync(env)) return env;
    throw new Error(`CHROME_PATH is set to ${env}, but nothing is there.`);
  }
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/snap/bin/chromium', '/opt/google/chrome/chrome',
    ...pf.map((p) => path.join(p, 'Google/Chrome/Application/chrome.exe')),
    ...pf.map((p) => path.join(p, 'Chromium/Application/chrome.exe')),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
      const p = path.join(dir, name);
      if (dir && fs.existsSync(p)) return p;
    }
  }
  throw new Error('Chrome or Chromium not found. Install it, or set CHROME_PATH to its executable.');
}
export const CHROME = (() => { try { return findChrome(); } catch { return null; } })();
export const KIT = fs.readFileSync(new URL('./qa-kit.js', import.meta.url), 'utf8');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// mobile: true also turns on touch, so (hover: none) and (pointer: coarse) match, like a real phone or tablet.
export const VIEWPORTS = {
  'phone-xs': { width: 320, height: 640, dpr: 2, mobile: true },
  'phone-s': { width: 360, height: 780, dpr: 2, mobile: true },
  phone: { width: 390, height: 844, dpr: 2, mobile: true },
  'phone-l': { width: 430, height: 932, dpr: 2, mobile: true },
  'phone-land': { width: 844, height: 390, dpr: 2, mobile: true },
  tablet: { width: 768, height: 1024, dpr: 2, mobile: true },
  'tablet-land': { width: 1024, height: 768, dpr: 2, mobile: true },
  'laptop-short': { width: 1280, height: 720, dpr: 1 },
  laptop: { width: 1366, height: 768, dpr: 1 },
  desktop: { width: 1440, height: 900, dpr: 1 },
  'desktop-l': { width: 1920, height: 1080, dpr: 1 },
  wide: { width: 2560, height: 1440, dpr: 1 },
};

/**
 * Launch the system Chrome. headless: false opens a real window (only for GPU/smoothness checks; say so first).
 * args: extra Chrome flags, e.g. ['--disable-webgl'] to see a canvas/WebGL fallback.
 * Scrollbars are overlay (no layout width), like macOS. Headless Chrome on a Mac can't reproduce
 * Windows' 15px classic scrollbars, so 100vw layouts need a real Windows check.
 */
export async function launch({ headless = true, args = [] } = {}) {
  return puppeteer.launch({
    executablePath: findChrome(),
    headless,
    defaultViewport: null,
    args: [
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      ...args,
    ],
  });
}

/**
 * Open `url` in a new page at viewport `vp` (a VIEWPORTS key or { width, height, dpr, mobile }).
 * `browser` can also be a BrowserContext (await browser.createBrowserContext()) for a true first visit.
 * Options:
 *   reducedMotion, colorScheme ('dark' | 'light'), forcedColors, cpu (throttle factor),
 *   network ('Slow 3G' | 'Fast 3G' | 'Slow 4G' | 'Fast 4G'), javaScript (false = no JS)
 *   basicAuth { username, password }, headers { name: value } (e.g. a Vercel protection-bypass header),
 *   cookies [{ name, value, domain, path }] (a logged-in test session), locale ('en-GB'), timezone ('Europe/London')
 *   guardExternal (default true): stop mailto:/tel:/... from opening apps (see guard())
 *   blockWrites (default false): abort POST/PUT/PATCH/DELETE requests and record them, so forms can be
 *     tested on production without sending anything; allowWrites: [RegExp] lets matching ones through
 *   wait (default true): run waitReady() with `ready` options { readySelector, readyFn, settle, ... }
 *   kit (default true): inject qa-kit.js
 * Returns { page, logs, status, ready }. logs collects console messages, page errors, failed requests,
 * HTTP >= 400 responses and blocked writes for the whole life of the page.
 */
export async function open(browser, url, vp = 'desktop', opts = {}) {
  const v = typeof vp === 'string' ? VIEWPORTS[vp] : vp;
  if (!v) throw new Error(`unknown viewport ${vp}`);
  const page = await browser.newPage();
  const logs = { console: [], errors: [], failed: [], http: [], blockedWrites: [] };
  page.on('console', (m) => logs.console.push({ type: m.type(), text: m.text().slice(0, 500), at: m.location()?.url }));
  page.on('pageerror', (e) => logs.errors.push(String(e?.stack || e)));
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_BLOCKED_BY_CLIENT' && logs.failed.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', (r) => r.status() >= 400 && logs.http.push({ url: r.url(), status: r.status() }));

  if (opts.kit !== false) await page.evaluateOnNewDocument(KIT);
  if (opts.basicAuth) await page.authenticate(opts.basicAuth);
  if (opts.headers) await page.setExtraHTTPHeaders(opts.headers);
  if (opts.cookies?.length) await page.setCookie(...opts.cookies);
  if (opts.locale) await page.setExtraHTTPHeaders({ ...(opts.headers || {}), 'Accept-Language': opts.locale });
  if (opts.timezone) await page.emulateTimezone(opts.timezone);
  if (opts.guardExternal !== false || opts.blockWrites) await guard(page, url, logs, opts);
  if (opts.javaScript === false) await page.setJavaScriptEnabled(false);
  await page.setViewport({ width: v.width, height: v.height, deviceScaleFactor: v.dpr ?? 1, isMobile: !!v.mobile, hasTouch: !!(v.touch ?? v.mobile) });

  const features = [];
  if (opts.reducedMotion) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
  if (opts.colorScheme) features.push({ name: 'prefers-color-scheme', value: opts.colorScheme });
  if (opts.forcedColors) features.push({ name: 'forced-colors', value: 'active' });
  if (features.length) await page.emulateMediaFeatures(features);
  if (opts.cpu > 1) await page.emulateCPUThrottling(opts.cpu);
  if (opts.network) await page.emulateNetworkConditions(PredefinedNetworkConditions[opts.network]);

  const res = await page.goto(url, { waitUntil: 'load', timeout: 90000 });
  let ready = null;
  if (opts.wait !== false && opts.javaScript !== false) ready = await waitReady(page, opts.ready);
  return { page, logs, status: res?.status(), ready };
}

/**
 * Request-level guards, both recorded in the page and in logs:
 * - guardExternal: rewrites navigations in the site's own scripts (location.href = / window.location = /
 *   location.assign() / location.replace()) to qa-kit's recorder, which lets normal URLs through and
 *   stops mailto:, tel:, sms: ... (link clicks, forms and window.open are caught by qa-kit itself).
 *   Only same-origin scripts are rewritten unless rewriteScripts: 'all'. window.__qaGuard reports counts.
 *   If a site misbehaves with the rewrite, open it with guardExternal: false and don't trigger email/phone
 *   actions in that run.
 * - blockWrites: aborts non-GET requests (form posts, API mutations, sign-ups, checkouts) except those
 *   matching allowWrites, and records method, URL and the first 500 characters of the body.
 * Request interception disables the HTTP cache; pass guardExternal: false for timing-only runs.
 */
async function guard(page, url, logs, opts) {
  const origin = new URL(url).origin;
  const patched = { href: 0, location: 0, assign: 0, replace: 0, scripts: 0 };
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      if (req.isInterceptResolutionHandled()) return;
      const method = req.method();
      if (opts.blockWrites && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !(opts.allowWrites || []).some((re) => re.test(req.url()))) {
        logs.blockedWrites.push({ method, url: req.url(), body: (req.postData() || '').slice(0, 500) });
        await req.abort('blockedbyclient');
        return;
      }
      const sameOrigin = req.url().startsWith(origin);
      if (opts.guardExternal !== false && req.resourceType() === 'script' && (sameOrigin || opts.rewriteScripts === 'all')) {
        const res = await fetch(req.url(), { headers: await fetchHeaders(page, req, opts) });
        let body = await res.text();
        const before = JSON.stringify(patched);
        body = body
          .replace(/(?<![\w$.])(?:window\.|document\.|self\.|top\.)?location\.href\s*=(?!=)/g, () => (patched.href++, 'window.__qaGo='))
          .replace(/(?<![\w$.])(?:window|document|self|top)\.location\s*=(?!=)/g, () => (patched.location++, 'window.__qaGo='))
          .replace(/(?<![\w$.])(?:window\.|document\.|self\.|top\.)?location\.(assign|replace)\(/g, (m, fn) => (patched[fn]++, `window.__qaNav.${fn}(`));
        if (JSON.stringify(patched) !== before) patched.scripts++;
        const headers = Object.fromEntries([...res.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(k)));
        await req.respond({ status: res.status, headers, contentType: res.headers.get('content-type') || 'text/javascript', body });
        return;
      }
      await req.continue();
    } catch (e) {
      logs.errors.push(`guard: ${e.message} (${req.url()})`);
      if (!req.isInterceptResolutionHandled()) await req.continue().catch(() => {});
    }
  });
  page.on('load', () => page.evaluate((p) => (window.__qaGuard = { patched: p.href + p.location + p.assign + p.replace, ...p }), patched).catch(() => {}));
}

// Headers for re-fetching a script in Node: what the browser would send that matters for access
// (cookies of a logged-in session, basic auth, protection-bypass headers, referer).
async function fetchHeaders(page, req, opts) {
  const keep = ['accept', 'referer', 'user-agent', 'authorization', ...Object.keys(opts.headers || {}).map((k) => k.toLowerCase())];
  const h = Object.fromEntries(Object.entries(req.headers()).filter(([k]) => keep.includes(k.toLowerCase())));
  if (opts.basicAuth) h.authorization = `Basic ${Buffer.from(`${opts.basicAuth.username}:${opts.basicAuth.password}`).toString('base64')}`;
  const cookies = await page.cookies(req.url()).catch(() => []);
  if (cookies.length) h.cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  return h;
}

const LOCKED = () => {
  const lock = (el) => {
    const cs = el && getComputedStyle(el);
    return !!cs && (/hidden|clip/.test(cs.overflowY) || cs.position === 'fixed');
  };
  return lock(document.documentElement) || lock(document.body);
};

/**
 * Wait until a visitor could really use the page, and measure how long that took:
 *  1. document complete and web fonts loaded
 *  2. readySelector / readyFn (string expression) if you know the site's own "ready" signal
 *  3. scrolling unlocked (loaders and intros lock html/body), up to lockTimeout
 *  4. network quiet (lazy content, late scripts), best effort
 *  5. layout stable: text and images in the viewport stop moving/fading for stableFor ms (up to maxWait)
 *  6. `settle` ms more
 * Returns { unlockedMs, stableMs, stable, lockedAtLoad, stillLocked }. unlockedMs is measured from
 * navigation start: the real wait for a visitor. stillLocked: the site scrolls inside a container, or a
 * modal (cookie wall, newsletter popup) is holding the page: look at a screenshot.
 */
export async function waitReady(page, { readySelector = null, readyFn = null, lockTimeout = 15000, stableFor = 700, maxWait = 12000, settle = 800 } = {}) {
  await page
    .waitForFunction(() => document.readyState === 'complete' && (!document.fonts || document.fonts.status === 'loaded'), { timeout: 30000, polling: 100 })
    .catch(() => {});
  if (readySelector) await page.waitForSelector(readySelector, { timeout: 30000 }).catch(() => {});
  if (readyFn) await page.waitForFunction(readyFn, { timeout: 30000, polling: 100 }).catch(() => {});
  const lockedAtLoad = await page.evaluate(LOCKED);
  if (lockedAtLoad) await page.waitForFunction(`!(${LOCKED.toString()})()`, { timeout: lockTimeout, polling: 100 }).catch(() => {});
  const unlockedMs = await page.evaluate(() => Math.round(performance.now()));
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 5000 }).catch(() => {});
  const { stable, ms } = await waitStable(page, { stableFor, maxWait });
  await sleep(settle);
  return { unlockedMs, stableMs: ms, stable, lockedAtLoad, stillLocked: await page.evaluate(LOCKED) };
}

/**
 * Wait until text and images in the viewport stop moving, resizing or fading for `stableFor` ms.
 * Ignores qa.config().ignoreClip containers (marquees, carousels). Returns { stable, ms }; stable: false
 * after maxWait means something keeps moving (a typing effect, an autoplaying hero): look at it.
 */
export async function waitStable(page, { stableFor = 700, maxWait = 12000, interval = 150 } = {}) {
  const t0 = Date.now();
  let last = null;
  let since = Date.now();
  while (Date.now() - t0 < maxWait) {
    const sig = await page
      .evaluate(() => {
        const H = innerHeight;
        const ignore = window.qa?.config().ignoreClip;
        const out = [document.documentElement.scrollHeight];
        let n = 0;
        for (const el of document.body.querySelectorAll('h1,h2,h3,h4,p,li,a,button,img,picture,video,label,input,figure')) {
          if (n > 400) break;
          const r = el.getBoundingClientRect();
          if (r.bottom < 0 || r.top > H || r.width === 0) continue;
          if (ignore && el.closest(ignore)) continue;
          out.push(Math.round(r.left / 2), Math.round(r.top / 2), Math.round(r.width / 2), Math.round(getComputedStyle(el).opacity * 10));
          n++;
        }
        return out.join(',');
      })
      .catch(() => null);
    if (sig !== null && sig === last) {
      if (Date.now() - since >= stableFor) return { stable: true, ms: Date.now() - t0 };
    } else {
      last = sig;
      since = Date.now();
    }
    await sleep(interval);
  }
  return { stable: false, ms: Date.now() - t0 };
}

/**
 * Find the site's pages: sitemap.xml (one level of sitemap indexes) plus a breadth-first crawl of
 * same-origin links, up to `max` pages and `depth` clicks from the start. Read-only page loads.
 * Returns [{ url, status, title, depth, from, finalUrl }] and, via templates(), groups them by URL shape
 * so you can sample every page type.
 */
export async function crawl(browser, start, { max = 40, depth = 3, exclude = /\.(pdf|zip|jpe?g|png|gif|svg|webp|avif|mp4|webm|mp3|xml|txt|json|ics)(\?|$)/i } = {}) {
  const origin = new URL(start).origin;
  const norm = (u) => {
    try {
      const x = new URL(u, start);
      x.hash = '';
      for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/i.test(k)) x.searchParams.delete(k);
      return x.href;
    } catch {
      return null;
    }
  };
  const queue = [[norm(start), 0, null]];
  const fromSitemap = async (u, level = 0) => {
    try {
      const r = await fetch(u);
      if (!r.ok) return;
      for (const m of (await r.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
        const loc = m[1].replace(/&amp;/g, '&');
        if (/\.xml(\?|$)/i.test(loc) && level < 1) await fromSitemap(loc, level + 1);
        else queue.push([norm(loc), 1, 'sitemap']);
      }
    } catch {
      // no sitemap
    }
  };
  await fromSitemap(`${origin}/sitemap.xml`);
  const page = await browser.newPage();
  const seen = new Map();
  while (queue.length && seen.size < max) {
    const [url, d, from] = queue.shift();
    if (!url || seen.has(url) || !url.startsWith(origin) || exclude.test(url)) continue;
    const entry = { url, status: null, title: null, depth: d, from, finalUrl: null };
    let links = [];
    try {
      const res = await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
      entry.status = res?.status() ?? null;
      entry.title = await page.title();
      entry.finalUrl = page.url();
      links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => a.href));
    } catch (e) {
      entry.status = `error: ${e.message.slice(0, 80)}`;
    }
    seen.set(url, entry);
    if (d < depth) for (const l of links) queue.push([norm(l), d + 1, url]);
  }
  await page.close();
  return [...seen.values()];
}

/** Group URLs by shape (/blog/my-post and /blog/other-post -> /blog/*) to see the site's page templates. */
export function templates(pages) {
  const groups = {};
  for (const p of pages) {
    const u = new URL(p.finalUrl || p.url);
    const segs = u.pathname.split('/').filter(Boolean);
    const key = segs.length === 0 ? '/' : `/${segs.slice(0, -1).join('/')}${segs.length > 1 ? '/' : ''}${segs.length > 1 ? '*' : segs[0]}`;
    (groups[key] ||= []).push(p.url);
  }
  return groups;
}

/**
 * Click the accept (or reject) button of a cookie/consent banner, for clean captures after you have
 * reviewed the banner itself. Looks only inside elements that look like consent UI. Banners rendered in
 * iframes (some consent platforms) aren't reached: handle those by hand.
 */
export async function dismissConsent(page, { action = 'accept' } = {}) {
  const first = await clickConsent(page, action);
  if (!first.clicked) return first;
  // Many banners answer with a confirmation ("You've accepted… Hide this message"): close that too.
  await sleep(600);
  const then = await clickConsent(page, 'hide');
  return { ...first, thenClosed: then.clicked };
}

function clickConsent(page, action) {
  return page.evaluate((action) => {
    // Button text starts with the intent ("Accept additional cookies", "Reject all", "Only necessary").
    const words = {
      accept: /^(accept|allow|agree|i agree|ok\b|okay|got it|i understand|yes)/i,
      reject: /^(reject|decline|deny|refuse|only (necessary|essential|required)|(necessary|essential|required) only|use (only )?(necessary|essential))/i,
      hide: /^(hide|close|dismiss|×|✕)/i,
    }[action];
    const roots = [
      ...document.querySelectorAll(
        '[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[id*="gdpr" i],[class*="gdpr" i],[id*="cmp" i],#onetrust-banner-sdk,#CybotCookiebotDialog,[aria-label*="cookie" i],[aria-label*="consent" i]',
      ),
    ];
    for (const root of roots) {
      for (const b of root.querySelectorAll('button,a,[role="button"],input[type="button"],input[type="submit"]')) {
        const t = (b.innerText || b.value || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
        if (t.length <= 48 && words.test(t) && window.qa?.visible(b) !== false) {
          b.click();
          return { clicked: t, banner: root.id || String(root.className).slice(0, 60) };
        }
      }
    }
    return { clicked: null, candidates: roots.length };
  }, action);
}

export const scrollY = (page) => page.evaluate(() => window.scrollY);
export const maxScroll = (page) => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

/** Document y of the top of `selector` (+ offset). Pinned sections: aim at the section, not the pinned child. */
export const sectionY = (page, selector, offset = 0) =>
  page.evaluate(
    (s, o) => {
      const el = document.querySelector(s);
      return el ? Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY + o)) : null;
    },
    selector,
    offset,
  );

/** Wait until scrollY has stopped changing for `quiet` ms. */
export async function waitStill(page, { quiet = 350, timeout = 10000 } = {}) {
  const t0 = Date.now();
  let last = await scrollY(page);
  let since = Date.now();
  while (Date.now() - t0 < timeout) {
    await sleep(60);
    const y = await scrollY(page);
    if (Math.abs(y - last) > 0.5) {
      last = y;
      since = Date.now();
    } else if (Date.now() - since >= quiet) break;
  }
  return last;
}

/**
 * Native jump to y. Smooth-scroll libraries (Lenis, Locomotive) and ScrollTrigger follow native scroll.
 * Deterministic: use it for still captures. Afterwards it waits for lazy content (network quiet) and for
 * the layout to stop moving (scrubbed/smoothed animations catch up, reveals finish), then `settle` ms more.
 * Sites that scroll inside a container instead of the window: pass `scroller` (a selector).
 */
export async function jumpTo(page, y, { settle = 500, scroller = null, maxWait = 6000 } = {}) {
  await page.evaluate(
    (y, s) => {
      const el = s && document.querySelector(s);
      if (el) el.scrollTop = y;
      else window.scrollTo(0, y);
    },
    y,
    scroller,
  );
  await waitStill(page);
  await page.waitForNetworkIdle({ idleTime: 300, timeout: 3000 }).catch(() => {});
  await waitStable(page, { maxWait });
  await sleep(settle);
  return scrollY(page);
}

/**
 * Scroll like a person: wheel events through Lenis until y is reached. The pointer parks at the left
 * edge (x = 4) so hover effects don't fire; move it yourself if you want them.
 */
export async function wheelTo(page, y, { step = 240, pause = 24, settle = 1400, x = 4 } = {}) {
  const vp = page.viewport();
  await page.mouse.move(x, Math.round(vp.height / 2));
  for (let round = 0; round < 4; round++) {
    let remaining = y - (await scrollY(page));
    if (Math.abs(remaining) <= 3) break;
    while (Math.abs(remaining) > 0.5) {
      const d = Math.sign(remaining) * Math.min(step, Math.abs(remaining));
      await page.mouse.wheel({ deltaY: d });
      remaining -= d;
      await sleep(pause);
    }
    await waitStill(page);
  }
  await sleep(settle);
  return scrollY(page);
}

/** Scroll stops that cover the whole page, one viewport at a time with `overlap` (0.15 = 15%) between them. */
export async function sweepStops(page, overlap = 0.15) {
  const { h, max } = await page.evaluate(() => ({ h: window.innerHeight, max: document.documentElement.scrollHeight - window.innerHeight }));
  const stops = [];
  for (let y = 0; y < max; y += Math.round(h * (1 - overlap))) stops.push(y);
  stops.push(max);
  return [...new Set(stops)];
}

/** Viewport screenshot. With `annotate` (qa.annotate items) the overlay is drawn first and removed after. */
export async function shot(page, file, { annotate = null, keep = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let result = null;
  if (annotate) result = await page.evaluate((items) => window.qa.annotate(items), annotate);
  await page.screenshot({ path: file, captureBeyondViewport: false });
  if (annotate && !keep) await page.evaluate(() => window.qa.clear());
  return result;
}

/** Call a qa-kit function in the page: await h.qa(page, 'lastLines', { maxWords: 2 }). */
export const qa = (page, fn, ...args) => page.evaluate((fn, args) => window.qa[fn](...args), fn, args);

/**
 * Record the screen while `action` runs (CDP screencast), for transitions and scroll-driven motion.
 * Frames are written to `dir` as 0001_0.000s.jpg, 0002_0.016s.jpg ... (time since the first frame).
 * Headless frame timing is not a smoothness measurement: use it to see what is drawn, in order.
 * Returns { frames, seconds, maxGapMs }.
 */
export async function record(page, dir, action, { ms = 3000, quality = 82 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const client = await page.createCDPSession();
  const vp = page.viewport();
  const dpr = vp.deviceScaleFactor || 1;
  const frames = [];
  client.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ data, ts: metadata.timestamp });
    client.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await client.send('Page.startScreencast', { format: 'jpeg', quality, maxWidth: vp.width * dpr, maxHeight: vp.height * dpr, everyNthFrame: 1 });
  const start = Date.now();
  if (action) await action();
  const left = ms - (Date.now() - start);
  if (left > 0) await sleep(left);
  await client.send('Page.stopScreencast');
  await client.detach();
  const base = frames[0]?.ts ?? 0;
  frames.forEach((f, i) =>
    fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(4, '0')}_${(f.ts - base).toFixed(3)}s.jpg`), Buffer.from(f.data, 'base64')),
  );
  const gaps = frames.slice(1).map((f, i) => (f.ts - frames[i].ts) * 1000);
  return { frames: frames.length, seconds: frames.length ? +(frames.at(-1).ts - base).toFixed(3) : 0, maxGapMs: Math.round(Math.max(0, ...gaps)) };
}

const lum = (r, g, b) => {
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * Real contrast of a text element against what is actually painted behind it (sky gradient, WebGL,
 * blurred blobs): hides the text, takes a viewport screenshot and compares the text colour with every
 * other pixel under the element's box. Text alpha and ancestor opacity are blended in.
 * blend: 'difference' models mix-blend-mode: difference (white text that inverts over what's behind it).
 * Returns { worst, p5, median, best } contrast ratios (WCAG: 4.5 body text, 3 large text / UI).
 * The element must be inside the viewport. Use p5 as the honest number (worst can be one grain pixel).
 */
export async function contrast(page, selector, { nth = 0, blend = null } = {}) {
  const info = await page.evaluate(
    (s, n) => {
      const el = document.querySelectorAll(s)[n];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      let opacity = 1;
      for (let a = el; a; a = a.parentElement) opacity *= parseFloat(getComputedStyle(a).opacity);
      const color = getComputedStyle(el).color;
      // Hide the text through the CSSOM: a strict Content-Security-Policy blocks injected <style> tags.
      const saved = [];
      for (const t of [el, ...el.querySelectorAll('*')]) {
        const props = ['color', '-webkit-text-fill-color', 'text-shadow', 'text-decoration-color'];
        saved.push([t, props.map((p) => [p, t.style.getPropertyValue(p), t.style.getPropertyPriority(p)])]);
        for (const p of props) t.style.setProperty(p, p === 'text-shadow' ? 'none' : 'transparent', 'important');
      }
      window.__qaProbe = saved;
      return { x: r.left, y: r.top, w: r.width, h: r.height, color, opacity, el: window.qa?.desc(el) };
    },
    selector,
    nth,
  );
  if (!info) return null;
  await sleep(60);
  const buf = await page.screenshot({ captureBeyondViewport: false });
  await page.evaluate(() => {
    for (const [t, props] of window.__qaProbe || []) {
      for (const [p, v, prio] of props) {
        if (v) t.style.setProperty(p, v, prio);
        else t.style.removeProperty(p);
      }
    }
    delete window.__qaProbe;
  });
  const png = PNG.sync.read(Buffer.from(buf)); // Puppeteer returns a Uint8Array; pngjs wants a Buffer
  const dpr = page.viewport().deviceScaleFactor || 1;
  const [tr, tg, tb, ta = 1] = info.color.match(/[\d.]+/g).map(Number);
  const alpha = ta * info.opacity;
  const x0 = Math.max(0, Math.floor(info.x * dpr));
  const y0 = Math.max(0, Math.floor(info.y * dpr));
  const x1 = Math.min(png.width, Math.ceil((info.x + info.w) * dpr));
  const y1 = Math.min(png.height, Math.ceil((info.y + info.h) * dpr));
  const ratios = [];
  const stepPx = Math.max(1, Math.round(dpr));
  for (let y = y0; y < y1; y += stepPx) {
    for (let x = x0; x < x1; x += stepPx) {
      const i = (png.width * y + x) * 4;
      const br = png.data[i];
      const bg = png.data[i + 1];
      const bb = png.data[i + 2];
      let fr = tr;
      let fg = tg;
      let fb = tb;
      if (blend === 'difference') {
        fr = Math.abs(tr - br);
        fg = Math.abs(tg - bg);
        fb = Math.abs(tb - bb);
      } else if (alpha < 1) {
        fr = tr * alpha + br * (1 - alpha);
        fg = tg * alpha + bg * (1 - alpha);
        fb = tb * alpha + bb * (1 - alpha);
      }
      ratios.push(ratio(lum(fr, fg, fb), lum(br, bg, bb)));
    }
  }
  if (!ratios.length) return { selector, note: 'element is outside the viewport' };
  ratios.sort((a, b) => a - b);
  const pct = (p) => +ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * p))].toFixed(2);
  return { selector, el: info.el, color: info.color, opacity: +info.opacity.toFixed(2), blend, worst: pct(0), p5: pct(0.05), median: pct(0.5), best: pct(1) };
}

/**
 * Press Tab `n` times from the current focus and record each stop: what has focus, where it is,
 * whether it is on screen and what focus indicator it shows (outline on the element or its ::before,
 * box-shadow, or a background change from :focus-visible).
 */
export async function tabWalk(page, n = 40, { pause = 160 } = {}) {
  const stops = [];
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('Tab');
    await sleep(pause);
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return { el: 'body (focus lost or wrapped)' };
        const cs = getComputedStyle(el);
        const before = getComputedStyle(el, '::before');
        const r = el.getBoundingClientRect();
        return {
          el: window.qa ? window.qa.desc(el) : el.tagName,
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          onScreen: r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth,
          outline: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 ? `${cs.outlineWidth} ${cs.outlineColor}` : null,
          beforeOutline: before.outlineStyle !== 'none' && parseFloat(before.outlineWidth) > 0 ? `${before.outlineWidth} ${before.outlineColor}` : null,
          boxShadow: cs.boxShadow !== 'none' ? cs.boxShadow.slice(0, 60) : null,
          background: cs.backgroundColor,
        };
      }),
    );
  }
  return stops;
}

/** Write JSON evidence (detector output, logs, perf) to disk. */
export function saveJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

/** A run folder: runs/<YYYY-MM-DD_HHMM><suffix>/ with the standard subfolders. */
export function runDir(suffix = '', root = path.join(os.tmpdir(), 'qa-runs')) {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const dir = path.join(root, `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${suffix}`);
  for (const sub of ['raw', 'annotated', 'frames', 'sheets', 'data']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  return dir;
}

/**
 * axe-core accessibility scan of the current page state (open the drawer or menu first to scan them).
 * Returns { violations, incomplete } trimmed to what a report needs. "incomplete" = needs a human
 * look (axe can't judge text over gradients/WebGL; use contrast() for those).
 */
export async function axe(page, { tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } = {}) {
  const src = fs.readFileSync(new URL('./node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
  if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(src);
  const res = await page.evaluate((tags) => window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations', 'incomplete'] }), tags);
  const trim = (list) =>
    list.map((r) => ({
      id: r.id,
      impact: r.impact,
      help: r.help,
      wcag: r.tags.filter((t) => /^wcag\d/.test(t)),
      url: r.helpUrl,
      nodes: r.nodes.slice(0, 12).map((n) => ({ target: n.target.join(' '), summary: (n.failureSummary || '').split('\n').slice(0, 3).join(' ') })),
      count: r.nodes.length,
    }));
  return { violations: trim(res.violations), incomplete: trim(res.incomplete) };
}
