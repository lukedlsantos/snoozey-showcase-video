// lib.mjs: small helpers shared by the showcase scripts (harness loading, ffmpeg, easings, in-page setup).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function fail(msg, code = 1) { console.error(msg); process.exit(code); }

/** Print the script's header comment as usage when --help or -h is passed. */
export function helpIfAsked(metaUrl) {
  if (!process.argv.slice(2).some((a) => a === '--help' || a === '-h')) return;
  const src = fs.readFileSync(new URL(metaUrl), 'utf8').split('\n');
  const out = [];
  for (const line of src) { if (line.startsWith('#!')) continue; if (!line.startsWith('//')) break; out.push(line.replace(/^\/\/ ?/, '')); }
  console.log(out.join('\n')); process.exit(0);
}

/**
 * Load the QA harness that ships next to this skill (<skill>/lib/qa/harness.mjs), relative to this file.
 * It brings puppeteer-core and the Chrome path (CHROME_PATH, or the system Chrome).
 */
export async function loadHarness() {
  const url = new URL('../lib/qa/harness.mjs', import.meta.url);
  if (!fs.existsSync(url)) fail(`The QA harness is missing (${fileURLToPath(url)}).\nThis skill expects its lib/qa folder next to scripts/. Copy the whole skill folder again.`);
  let h;
  try { h = await import(url.href); }
  catch (e) {
    if (e && e.code === 'ERR_MODULE_NOT_FOUND') fail(`The harness can't load its packages (${e.message.split('\n')[0]}).\nRun: cd "${fileURLToPath(new URL('../lib/qa/', import.meta.url))}" && npm install`);
    throw e;
  }
  if (!fs.existsSync(h.CHROME)) fail(`Chrome not found at ${h.CHROME}.\nInstall Chrome or chrome-headless-shell and set CHROME_PATH=/path/to/chrome.`);
  return h;
}

/** ffmpeg from FFMPEG, or `ffmpeg` on PATH; exits with an install hint when it is missing. */
export function ffmpegBin() {
  const ff = process.env.FFMPEG || 'ffmpeg';
  const r = spawnSync(ff, ['-version'], { stdio: 'ignore' });
  if (r.error || r.status !== 0) fail(`ffmpeg not found (${ff}).\nInstall it (macOS: brew install ffmpeg, Debian/Ubuntu: apt install ffmpeg, Windows: winget install ffmpeg) or set FFMPEG=/path/to/ffmpeg.`);
  return ff;
}

export function readJSON(file, hint) {
  if (!fs.existsSync(file)) fail(`${file} is missing. ${hint || ''}`.trim());
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { fail(`${file} is not valid JSON: ${e.message}`); }
}

// Easings shared by the take, the capture and the edit.
export const qio = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);       // quad in-out ("io")
export const cio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);   // cubic in-out
export const sine = (t) => (1 - Math.cos(Math.PI * t)) / 2;
export const easeBy = (name, p) => (name === 'io' ? qio(p) : name === 'sine' ? sine(p) : name === 'lin' ? p : 0);

/** Scroll position at take time t from the keyframes K ([time, scrollY, ease]); null before the first. */
export function scrollAt(K, t) {
  if (!K || !K.length || t < K[0][0]) return null;
  if (t >= K.at(-1)[0]) return K.at(-1)[1];
  for (let i = 0; i < K.length - 1; i++) if (t >= K[i][0] && t < K[i + 1][0]) {
    const p = (t - K[i][0]) / (K[i + 1][0] - K[i][0]);
    return K[i][1] + (K[i + 1][1] - K[i][1]) * easeBy(K[i + 1][2], p);
  }
  return K.at(-1)[1];
}

export const UA_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export const UA_PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/**
 * Runs inside the page before any page script (pass to evaluateOnNewDocument with { hide, blur }).
 * - Catches a Lenis instance as window.lenis, so scrolling can go through it.
 * - Hides the given selectors.
 * - Blurs digits and currency amounts inside the `blur` selectors; the words around them stay readable.
 */
export function pageSetup({ hide, blur }) {
  let _L;
  Object.defineProperty(window, 'Lenis', { configurable: true, get: () => _L, set: (v) => { _L = class extends v { constructor(o) { super(o); window.lenis = this; } }; } });
  addEventListener('DOMContentLoaded', () => {
    if (!hide.length) return;
    const s = document.createElement('style'); s.textContent = hide.join(',') + '{display:none!important}'; document.head.appendChild(s);
  });
  if (!blur.length) return;
  const run = () => {
    if (!document.getElementById('sv-blur-style')) {
      const st = document.createElement('style'); st.id = 'sv-blur-style';
      st.textContent = '.sv-blur{display:inline-block;color:transparent!important;-webkit-text-fill-color:transparent!important;background:linear-gradient(90deg,rgba(128,128,128,.22),rgba(128,128,128,.34),rgba(128,128,128,.22))!important;border-radius:.3em;box-shadow:inset 0 0 0 1px rgba(128,128,128,.2);filter:blur(.6px);line-height:1;vertical-align:.04em;padding:0 .08em}';
      document.head.appendChild(st);
    }
    const re = /((?:[A-Z]{2,3}\s?)?[$£€¥₹₱]?\d[\d.,]*(?:\s?[kKmM]\b)?(?:\s?\/\s?(?:month|mo|year|yr|week|wk|hour|hr|day)\b)?)/g;
    const walk = (n) => {
      if (n.nodeType === 3) {
        if (/\d/.test(n.textContent) && !n.parentElement.closest('.sv-blur')) {
          const span = document.createElement('span');
          span.innerHTML = n.textContent.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(re, '<span class="sv-blur">$1</span>');
          n.replaceWith(...span.childNodes);
        }
      } else if (n.nodeType === 1 && !/^(SCRIPT|STYLE)$/.test(n.tagName)) n.childNodes.forEach(walk);
    };
    for (const sel of blur) for (const root of document.querySelectorAll(sel)) { if (root.dataset.svBlurred) continue; root.dataset.svBlurred = '1'; [...root.childNodes].forEach(walk); }
  };
  addEventListener('load', () => { setTimeout(run, 1500); setTimeout(run, 4000); });
}
