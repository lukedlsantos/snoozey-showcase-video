/*
 * qa-kit.js: in-page helpers for a website QA agent. Works on any site.
 *
 * Inject before the page loads (starts the performance observers and the external-app guard early):
 *   await page.evaluateOnNewDocument(src)            // Puppeteer; harness.mjs does this for you
 *   await page.addInitScript({ path })               // Playwright (WebKit, Firefox)
 * or into a page that is already open (Claude in Chrome's javascript tool, DevTools console):
 *   paste the whole file, then call window.qa.*
 *
 * Everything hangs off window.qa:
 *   qa.annotate(items, opts)  numbered ellipses / boxes / gap measurements drawn over the viewport
 *   qa.clear()                remove the overlay (raw screenshots must be taken without it)
 *   qa.lastLines(opts)        text blocks whose last line holds <= 2 words (lone words, short tails)
 *   qa.overflow()             elements cut off at the viewport's left or right edge
 *   qa.clipped()              text clipped by its own box or by a clipping ancestor
 *   qa.targets(opts)          interactive elements under 24px (WCAG 2.5.8) or 44px (touch comfort)
 *   qa.covered()              interactive elements whose centre is covered by another element
 *   qa.pointerOnly()          things with cursor: pointer that a keyboard can't reach
 *   qa.audit(opts)            type / colour / radius / shadow values in use, and off-palette colours
 *   qa.tokens()               the site's own design tokens: CSS custom properties on :root (colours, fonts, sizes)
 *   qa.stack()                framework, CMS, libraries, analytics, fonts and widgets the page uses
 *   qa.layers()               fixed/sticky elements, scroll lock, running animations, autoplaying media
 *   qa.outline()              title, lang, meta, headings, landmarks, images, links, forms
 *   qa.styles(target)         computed styles + box of one element, for evidence
 *   qa.fonts()                web font loading status
 *   qa.perf(since)            layout shifts (with sources), long animation frames, slow events, LCP
 *   qa.now()                  performance.now(), to scope qa.perf() to one interaction
 *   qa.desc(el)               short readable description of an element
 *   qa.config(opts)           set the palette, split-text and ignore selectors for this site
 *   qa.external()             mailto:/tel:/sms:/... navigations the guard stopped, decoded
 *   qa.guarded()              how many same-origin script assignments harness.open() rerouted
 *
 * Detectors tag what they find with data-qa-* attributes, so findings can be annotated by selector:
 *   qa.lastLines()  ->  [{ qa: '[data-qa-ll="2"]', lastLine: 'moving.', ... }]
 *   qa.annotate([{ n: 7, target: '[data-qa-ll="2"]', sev: 'minor', label: 'Lone word on the last line' }])
 *
 * Nothing here changes layout: the overlay is position: fixed, pointer-events: none, above everything,
 * and detector tags are plain attributes. Run detectors only once animations have settled.
 */
(() => {
  if (window.qa) return;

  // Never let a test open an app on the tester's computer. A mailto: or tel: navigation from headless
  // Chrome on a Mac really launches Mail.app / FaceTime with a filled-in draft. Everything is recorded
  // (qa.external()) instead of launched:
  //  - clicks on links to external schemes, and forms whose action is one, are cancelled here;
  //  - window.open() to an external scheme is swallowed;
  //  - location.href = / location.assign() / location.replace() inside the site's own scripts are
  //    rewritten by harness.open() to window.__qaGo / window.__qaNav, which land here.
  //    Third-party scripts aren't rewritten; check qa.guarded() before triggering anything risky.
  const EXTERNAL = /^(mailto|tel|sms|facetime|facetime-audio|callto|skype|whatsapp|viber|fb-messenger|tg|maps|itms-apps|market|intent):/i;
  const external = [];
  const keep = (url, via) => {
    let decoded = url;
    try {
      decoded = decodeURIComponent(url);
    } catch {
      // keep the raw URL
    }
    external.push({ url, decoded, via, t: Math.round(performance.now()) });
  };
  document.addEventListener(
    'click',
    (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href]');
      if (a && EXTERNAL.test(a.getAttribute('href'))) {
        keep(a.href, 'link');
        e.preventDefault();
      }
    },
    true,
  );
  document.addEventListener(
    'submit',
    (e) => {
      const action = e.target && e.target.getAttribute && e.target.getAttribute('action');
      if (action && EXTERNAL.test(action)) {
        keep(action, 'form action');
        e.preventDefault();
      }
    },
    true,
  );
  const nativeOpen = window.open;
  window.open = function qaOpen(url, ...rest) {
    if (url && EXTERNAL.test(String(url))) {
      keep(String(url), 'window.open');
      return null;
    }
    return nativeOpen.call(window, url, ...rest);
  };
  const go = (u, via, fn) => (EXTERNAL.test(String(u)) ? keep(String(u), via) : fn(String(u)));
  Object.defineProperty(window, '__qaGo', {
    configurable: true,
    get: () => window.location.href,
    set: (url) => go(url, 'location.href', (u) => (window.location.href = u)),
  });
  window.__qaNav = {
    assign: (url) => go(url, 'location.assign', (u) => window.location.assign(u)),
    replace: (url) => go(url, 'location.replace', (u) => window.location.replace(u)),
  };

  // Severity colours, chosen to stay visible on light, dark and saturated backgrounds.
  const SEV = {
    critical: '#e0002a',
    major: '#ff6a00',
    minor: '#0a84ff',
    nit: '#9b51e0',
    good: '#00a854',
    info: '#4b5563',
  };
  const OVERLAY_ID = '__qa_overlay';
  const NS = 'http://www.w3.org/2000/svg';
  const INTERACTIVE =
    'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[tabindex]:not([tabindex="-1"])';

  // Per-site settings, changed with qa.config({...}).
  //  palette:       { '#hex': 'name' } or ['#hex', ...]; null = use the colours declared as CSS custom
  //                 properties on :root (qa.tokens()). audit() reports colours outside it.
  //  splitSelector: containers whose text an animation library splits into one block per line or word
  //                 (GSAP SplitText, Splitting.js, SplitType). Those lines come from natural wrapping.
  //  ignoreClip:    containers that overflow on purpose (marquees, tickers, carousels' off-screen slides).
  const config = {
    palette: null,
    splitSelector: '[data-split],[data-splitting],[data-split-text],[data-split-type],.split-lines,.splitting',
    ignoreClip: '[data-marquee],[data-marquee-row],[class*="marquee" i],[class*="ticker" i],[class*="swiper" i],[class*="slick" i],[class*="carousel" i],[class*="embla" i]',
  };

  // ---------------------------------------------------------------- helpers

  const vw = () => document.documentElement.clientWidth;
  const vh = () => window.innerHeight;
  const isOverlay = (el) => !!(el && el.closest && el.closest('#' + OVERLAY_ID));
  const round = (r) =>
    r && {
      x: Math.round(r.x ?? r.left),
      y: Math.round(r.y ?? r.top),
      w: Math.round(r.w ?? r.width),
      h: Math.round(r.h ?? r.height),
    };

  function desc(el) {
    if (!el) return String(el);
    if (el.nodeType === 3) return `${desc(el.parentElement)} (text)`;
    if (el.nodeType !== 1) return String(el);
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    s += [...el.attributes]
      .filter((a) => a.name.startsWith('data-') && !a.name.startsWith('data-qa'))
      .slice(0, 2)
      .map((a) => `[${a.name}${a.value && a.value.length < 24 ? `="${a.value}"` : ''}]`)
      .join('');
    const role = el.getAttribute('role');
    if (role) s += `[role=${role}]`;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3) : [];
    if (cls.length) s += '.' + cls.join('.');
    const label = el.getAttribute('aria-label');
    const text = (label || el.textContent || '').trim().replace(/\s+/g, ' ');
    if (text) s += ` "${text.slice(0, 48)}${text.length > 48 ? '…' : ''}"`;
    return s;
  }

  function visible(el) {
    if (!el || !el.isConnected || isOverlay(el)) return false;
    if (el.closest('[inert]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) {
      return false;
    }
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility !== 'visible') return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1) return false; // .sr-only
    return r.width > 0 && r.height > 0;
  }

  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < vh() && r.right > 0 && r.left < vw();
  };
  const context = (el) => {
    const c = el.parentElement?.closest('h1,h2,h3,h4,h5,h6,p,li,a,button,label,dd,dt');
    return c ? desc(c) : undefined;
  };

  function retag(attr) {
    document.querySelectorAll(`[${attr}]`).forEach((e) => e.removeAttribute(attr));
  }

  function tagger(attr) {
    retag(attr);
    let n = 0;
    return (el) => {
      const id = String(++n);
      el.setAttribute(attr, id);
      return `[${attr}="${id}"]`;
    };
  }

  const directText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());

  /** A target is a CSS selector, an element, an array of either (union), or a viewport rect {x, y, w, h}. */
  function rectOf(target, nth = 0) {
    if (!target) return null;
    if (typeof target === 'object' && !(target instanceof Element) && !Array.isArray(target) && 'x' in target && 'y' in target) {
      return { x: target.x, y: target.y, w: target.w ?? target.width ?? 0, h: target.h ?? target.height ?? 0 };
    }
    let els;
    if (target instanceof Element) els = [target];
    else if (Array.isArray(target)) els = target.flatMap((t) => (t instanceof Element ? [t] : [...document.querySelectorAll(t)]));
    else {
      const all = [...document.querySelectorAll(target)].filter((e) => !isOverlay(e));
      els = nth === 'all' ? all : all[nth] ? [all[nth]] : [];
    }
    const rs = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width || r.height);
    if (!rs.length) return null;
    const x = Math.min(...rs.map((r) => r.left));
    const y = Math.min(...rs.map((r) => r.top));
    return { x, y, w: Math.max(...rs.map((r) => r.right)) - x, h: Math.max(...rs.map((r) => r.bottom)) - y };
  }

  // ---------------------------------------------------------------- overlay

  function overlay() {
    let root = document.getElementById(OVERLAY_ID);
    if (root) return root;
    root = document.createElement('div');
    root.id = OVERLAY_ID;
    root.setAttribute('aria-hidden', 'true');
    root.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:visible;mix-blend-mode:normal;' +
      'font:600 13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;letter-spacing:0;text-transform:none;';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.cssText = 'position:absolute;inset:0;overflow:visible';
    root.appendChild(svg);
    (document.body || document.documentElement).appendChild(root);
    return root;
  }

  function svgEl(name, attrs) {
    const el = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }

  // White halo + coloured stroke + dark edge: readable on any background.
  function stroke(svg, color, build, dashed = false) {
    const g = svgEl('g', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    g.style.filter = 'drop-shadow(0 0 1px rgba(0,0,0,.9)) drop-shadow(0 2px 4px rgba(0,0,0,.3))';
    const halo = build();
    halo.setAttribute('stroke', '#fff');
    halo.setAttribute('stroke-width', '8');
    const line = build();
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', '4');
    if (dashed) line.setAttribute('stroke-dasharray', '10 7');
    g.append(halo, line);
    svg.appendChild(g);
  }

  // Placed badges and labels, so later ones can move out of the way.
  let placed = [];
  const hits = (a) => placed.some((b) => a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 4 && a.y + a.h + 4 > b.y);

  function badge(root, x, y, n, color) {
    for (let i = 0; i < 8 && hits({ x: x - 15, y: y - 15, w: 30, h: 30 }); i++) y += 34;
    placed.push({ x: x - 15, y: y - 15, w: 30, h: 30 });
    const b = document.createElement('div');
    b.textContent = n;
    b.style.cssText =
      `position:absolute;left:${x - 15}px;top:${y - 15}px;min-width:30px;height:30px;padding:0 7px;box-sizing:border-box;` +
      `border-radius:15px;background:${color};color:#fff;border:2px solid #fff;display:flex;align-items:center;justify-content:center;` +
      'box-shadow:0 0 0 1px rgba(0,0,0,.65),0 3px 8px rgba(0,0,0,.35);font-size:13px;font-weight:700;white-space:nowrap;';
    root.appendChild(b);
    return y;
  }

  function label(root, x, y, text, color) {
    const W = vw();
    const H = vh();
    const l = document.createElement('div');
    l.textContent = text;
    l.style.cssText =
      'position:absolute;left:0;top:0;max-width:340px;padding:5px 9px 6px;border-radius:6px;background:rgba(14,12,26,.93);' +
      `color:#fff;border-left:4px solid ${color};box-shadow:0 4px 14px rgba(0,0,0,.35);white-space:normal;`;
    root.appendChild(l);
    const lw = l.offsetWidth;
    const lh = l.offsetHeight;
    let left = x + 22;
    let top = y - lh / 2;
    if (left + lw > W - 6) left = x - 22 - lw; // no room on the right: put it on the left
    if (left < 6) {
      left = Math.max(6, Math.min(W - lw - 6, x - lw / 2)); // no room either side: put it below
      top = y + 22;
    }
    top = Math.max(6, Math.min(H - lh - 6, top));
    for (let i = 0; i < 10 && hits({ x: left, y: top, w: lw, h: lh }); i++) top = Math.min(H - lh - 6, top + lh + 6);
    placed.push({ x: left, y: top, w: lw, h: lh });
    l.style.left = `${left}px`;
    l.style.top = `${top}px`;
  }

  /**
   * Draw annotations over the viewport. Each item:
   *   { n, target, nth, shape, sev, label, pad, dashed }
   *     n       number on the badge (use the finding number, e.g. 12 for F012)
   *     target  CSS selector | element | [selectors] (union) | {x, y, w, h} viewport rect
   *     nth     which match of a selector (default 0), or 'all' for the union of every match
   *     shape   'auto' (default: an ellipse around small things, a rounded box around big areas) | 'ellipse' | 'box'
   *     sev     'critical' | 'major' | 'minor' | 'nit' | 'good' | 'info'
   *     label   short text shown next to the badge
   *     dashed  true for "expected position / should be here" outlines
   *   or a measurement:
   *   { n, shape: 'gap', a: target, b: target, axis: 'y' | 'x', sev, label, at }
   *     draws a dimension line between the facing edges of a and b and prints the distance in px
   *     (negative = overlap). `at` pins the line's x (axis y) or y (axis x).
   * Returns one entry per item: { n, ok, rect | px, note }. ok: false means not found or off-screen.
   * Clears earlier annotations unless opts.keep is true.
   */
  function annotate(items, { keep = false } = {}) {
    if (!keep) clear();
    const root = overlay();
    const svg = root.querySelector('svg');
    const W = vw();
    const H = vh();
    const out = [];
    (Array.isArray(items) ? items : [items]).forEach((it, i) => {
      const n = it.n ?? i + 1;
      const color = SEV[it.sev] || it.color || SEV.major;
      const pad = it.pad ?? 8;

      if (it.shape === 'gap') {
        const a = rectOf(it.a, it.nthA ?? 0);
        const b = rectOf(it.b, it.nthB ?? 0);
        if (!a || !b) {
          out.push({ n, ok: false, note: 'gap: a or b not found' });
          return;
        }
        const axis = it.axis || 'y';
        let x1, y1, x2, y2, d;
        if (axis === 'y') {
          const [top, bottom] = a.y <= b.y ? [a, b] : [b, a];
          y1 = top.y + top.h;
          y2 = bottom.y;
          d = y2 - y1;
          const l = Math.max(top.x, bottom.x);
          const r = Math.min(top.x + top.w, bottom.x + bottom.w);
          x1 = x2 = it.at ?? (r > l ? (l + r) / 2 : top.x + top.w / 2);
          stroke(svg, color, () => svgEl('path', { d: `M${x1 - 10} ${y1}H${x1 + 10}M${x1} ${y1}V${y2}M${x2 - 10} ${y2}H${x2 + 10}` }));
          const yb = badge(root, x1 + 20, (y1 + y2) / 2, n, color);
          label(root, x1 + 20, yb, `${it.label ? `${it.label}: ` : ''}${Math.round(d * 10) / 10}px`, color);
        } else {
          const [left, right] = a.x <= b.x ? [a, b] : [b, a];
          x1 = left.x + left.w;
          x2 = right.x;
          d = x2 - x1;
          const t = Math.max(left.y, right.y);
          const btm = Math.min(left.y + left.h, right.y + right.h);
          y1 = y2 = it.at ?? (btm > t ? (t + btm) / 2 : left.y + left.h / 2);
          stroke(svg, color, () => svgEl('path', { d: `M${x1} ${y1 - 10}V${y1 + 10}M${x1} ${y1}H${x2}M${x2} ${y2 - 10}V${y2 + 10}` }));
          const yb = badge(root, (x1 + x2) / 2, y1 - 22, n, color);
          label(root, (x1 + x2) / 2, yb, `${it.label ? `${it.label}: ` : ''}${Math.round(d * 10) / 10}px`, color);
        }
        out.push({ n, ok: true, shape: 'gap', axis, px: Math.round(d * 10) / 10 });
        return;
      }

      const r = rectOf(it.target, it.nth ?? 0);
      if (!r) {
        out.push({ n, ok: false, note: `no match for ${typeof it.target === 'string' ? it.target : JSON.stringify(it.target)}` });
        return;
      }
      let shape = it.shape || 'auto';
      if (shape === 'auto') shape = r.w <= 380 && r.h <= 220 ? 'ellipse' : 'box';
      let bx;
      let by;
      if (shape === 'ellipse') {
        // 1.42 ≈ √2: the smallest same-proportion ellipse that still contains the box's corners.
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h / 2;
        const rx = Math.max(18, (r.w / 2) * 1.42 + pad);
        const ry = Math.max(18, (r.h / 2) * 1.42 + pad);
        stroke(svg, color, () => svgEl('ellipse', { cx, cy, rx, ry }), it.dashed);
        bx = cx - rx * 0.7071;
        by = cy - ry * 0.7071;
      } else {
        const x = r.x - pad;
        const y = r.y - pad;
        stroke(svg, color, () => svgEl('rect', { x, y, width: r.w + pad * 2, height: r.h + pad * 2, rx: 12, ry: 12 }), it.dashed);
        bx = x;
        by = y;
      }
      bx = Math.max(17, Math.min(W - 17, bx));
      by = Math.max(17, Math.min(H - 17, by));
      const yb = badge(root, bx, by, n, color);
      if (it.label) label(root, bx, yb, it.label, color);
      const offscreen = r.y > H || r.y + r.h < 0 || r.x > W || r.x + r.w < 0;
      out.push({ n, ok: !offscreen, shape, rect: round(r), note: offscreen ? 'target is outside the viewport: scroll to it first' : undefined });
    });
    return out;
  }

  function clear() {
    document.getElementById(OVERLAY_ID)?.remove();
    placed = [];
  }

  // ---------------------------------------------------------------- detectors

  /**
   * Text blocks whose last line holds <= maxWords words: lone words (widows) and short tails.
   * Lines set by markup (<br>, or one block child per line) are usually deliberate: `setByMarkup`
   * says so; judge those by eye, don't report them blindly.
   * Returns [{ qa, el, lines, lastLine, lastLineWords, setByMarkup, inViewport, text }].
   */
  function lastLines({ selector = 'h1,h2,h3,h4,h5,h6,p,li,dt,dd,blockquote,figcaption,legend,label', maxWords = 2, minWords = 4, inViewport = false } = {}) {
    const tag = tagger('data-qa-ll');
    const res = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(selector)) {
      if (!visible(el)) continue;
      // Leaf blocks only: an <li> holding two <p>s is measured as the two <p>s.
      if ([...el.querySelectorAll(selector)].some((d) => visible(d))) continue;
      const words = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: (t) => {
          const p = t.parentElement;
          if (!t.data.trim() || !p || !visible(p)) return NodeFilter.FILTER_REJECT;
          return p.getBoundingClientRect().width > 2 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; // skip sr-only
        },
      });
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const re = /\S+/g;
        let m;
        while ((m = re.exec(t.data))) {
          if (!/[\p{L}\p{N}]/u.test(m[0])) continue; // punctuation-only tokens (·, —) aren't words
          const range = document.createRange();
          range.setStart(t, m.index);
          range.setEnd(t, m.index + m[0].length);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          if (!rects.length) continue;
          const r = rects[rects.length - 1]; // a word split across lines ends on its last rect
          words.push({ w: m[0], mid: (r.top + r.bottom) / 2, h: r.height });
        }
      }
      if (words.length < minWords) continue;
      const lines = [];
      for (const w of words) {
        const line = lines.find((l) => Math.abs(l.mid - w.mid) < Math.max(4, Math.min(l.h, w.h) * 0.5));
        if (line) line.words.push(w.w);
        else lines.push({ mid: w.mid, h: w.h, words: [w.w] });
      }
      if (lines.length < 2) continue;
      lines.sort((a, b) => a.mid - b.mid);
      const last = lines[lines.length - 1].words;
      if (last.length > maxWords) continue;
      const text = el.textContent.trim().replace(/\s+/g, ' ');
      if (seen.has(text)) continue; // nested matches (h3 > a) report once
      seen.add(text);
      const r = el.getBoundingClientRect();
      // Lines set by markup (<br>, or one block child per line) are deliberate. Text-splitting libraries
      // (config.splitSelector) also make block lines, but from natural wrapping.
      const gsapSplit = !!(config.splitSelector && el.closest(config.splitSelector));
      const blockKids = [...el.children].filter((c) => /^(block|flex|grid|table)$/.test(getComputedStyle(c).display)).length;
      res.push({
        qa: tag(el),
        el: desc(el),
        lines: lines.length,
        lastLine: last.join(' '),
        lastLineWords: last.length,
        setByMarkup: !gsapSplit && (!!el.querySelector('br') || blockKids >= 2),
        inViewport: r.bottom > 0 && r.top < vh(),
        text: text.slice(0, 140),
      });
    }
    return inViewport ? res.filter((r) => r.inViewport) : res;
  }

  /** Elements that stick out past the viewport's left/right edge without a clipping ancestor inside the viewport (body clips them: content is cut off). */
  function overflow() {
    const tag = tagger('data-qa-of');
    const W = vw();
    const offenders = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.right <= W + 0.5 && r.left >= -0.5) continue;
      if (el.parentElement?.closest('[data-qa-of]')) continue; // report the outermost offender only
      let contained = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (cs.overflowX !== 'visible' || cs.clipPath !== 'none' || /paint|strict|content/.test(cs.contain)) {
          const ar = a.getBoundingClientRect();
          if (ar.right <= W + 0.5 && ar.left >= -0.5) {
            contained = true;
            break;
          }
        }
      }
      if (contained) continue;
      offenders.push({ qa: tag(el), el: desc(el), left: Math.round(r.left), right: Math.round(r.right), overBy: Math.round(Math.max(r.right - W, -r.left)) });
    }
    return {
      viewportWidth: W,
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      offenders: offenders.sort((a, b) => b.overBy - a.overBy).slice(0, 40),
    };
  }

  /**
   * Text that is cut off: by its own overflow/ellipsis, or by the nearest clipping ancestor.
   * Only elements in the viewport by default, because off-screen elements may not have revealed yet
   * (scroll reveals often park text below a mask until it's scrolled to). overY on a line mask means
   * the glyphs (descenders: g, y, p) reach past the mask: look at them in a screenshot.
   */
  function clipped({ inViewport = true } = {}) {
    const tag = tagger('data-qa-cl');
    const res = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el) || (inViewport && !inView(el))) continue;
      const mask = el.classList.contains('line-mask');
      if (!directText(el) && !mask) continue;
      if (config.ignoreClip && el.closest(config.ignoreClip)) continue; // overflows on purpose
      const cs = getComputedStyle(el);
      const overX = el.scrollWidth - el.clientWidth;
      const overY = el.scrollHeight - el.clientHeight;
      const self = (cs.overflowX !== 'visible' && overX > 1) || (cs.overflowY !== 'visible' && overY > 1) || (cs.textOverflow === 'ellipsis' && overX > 0);
      let by = null;
      if (!self && directText(el)) {
        const r = el.getBoundingClientRect();
        for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
          const acs = getComputedStyle(a);
          if (acs.overflowX === 'visible' && acs.overflowY === 'visible' && acs.clipPath === 'none') continue;
          const ar = a.getBoundingClientRect();
          if (r.left < ar.left - 1 || r.right > ar.right + 1 || r.top < ar.top - 1 || r.bottom > ar.bottom + 1) by = desc(a);
          break;
        }
      }
      if (!self && !by) continue;
      res.push({ qa: tag(el), el: desc(el), in: context(el), overX, overY, ellipsis: cs.textOverflow === 'ellipsis', mask, clippedBy: by || 'itself' });
    }
    return res;
  }

  // Hit area of an interactive element: stretched links (::before inset-0) cover their containing block,
  // and a visually hidden radio/checkbox is hit through its <label>.
  function hitRect(el) {
    const before = getComputedStyle(el, '::before');
    if (before.content !== 'none' && before.position === 'absolute') {
      let cb = el.parentElement;
      while (cb && getComputedStyle(cb).position === 'static') cb = cb.parentElement;
      if (cb) return { r: cb.getBoundingClientRect(), stretched: true };
    }
    if (el.matches('input') && el.closest('label')) return { r: el.closest('label').getBoundingClientRect(), viaLabel: true };
    return { r: el.getBoundingClientRect() };
  }

  /** Interactive elements smaller than `comfortable` (44, touch) and flagged when under `min` (24, WCAG 2.2 AA 2.5.8 unless spaced). */
  function targets({ min = 24, comfortable = 44 } = {}) {
    const tag = tagger('data-qa-tt');
    const res = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (isOverlay(el) || el.closest('[inert]')) continue;
      const label = el.matches('input') ? el.closest('label') : null;
      if (!(label ? visible(label) : visible(el))) continue;
      const { r, stretched, viaLabel } = hitRect(el);
      if (!r.width || !r.height) continue;
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      if (w >= comfortable && h >= comfortable) continue;
      res.push({
        qa: tag(el),
        el: desc(viaLabel ? label : el),
        w,
        h,
        level: w < min || h < min ? `under ${min}px (WCAG 2.5.8 AA unless spaced)` : `under ${comfortable}px (touch comfort)`,
        stretched: !!stretched,
      });
    }
    return res;
  }

  /** Interactive elements in the viewport whose centre point is covered by something else (fixed bars, overlays, stacking bugs). */
  function covered() {
    const tag = tagger('data-qa-cv');
    const res = [];
    const W = vw();
    const H = vh();
    const ov = document.getElementById(OVERLAY_ID);
    if (ov) ov.style.display = 'none';
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (el.closest('[inert]')) continue;
      const label = el.matches('input') ? el.closest('label') : null;
      const host = label || el;
      if (!visible(host)) continue;
      const r = host.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
      const top = document.elementFromPoint(cx, cy);
      if (!top || top === host || host.contains(top)) continue;
      res.push({ qa: tag(el), el: desc(host), coveredBy: desc(top) });
    }
    if (ov) ov.style.display = '';
    return res;
  }

  /** Elements that look clickable (cursor: pointer) but aren't links, buttons or focusable: keyboard users can't reach them. */
  function pointerOnly() {
    const tag = tagger('data-qa-po');
    const res = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el) || getComputedStyle(el).cursor !== 'pointer') continue;
      if (el.closest(INTERACTIVE) || el.closest('label')) continue;
      const p = el.parentElement;
      if (p && getComputedStyle(p).cursor === 'pointer' && !p.closest(INTERACTIVE)) continue; // outermost only
      res.push({ qa: tag(el), el: desc(el) });
    }
    return res;
  }

  function toHex(c) {
    const m = c && c.match(/^rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (a === 0) return null;
    return { hex: '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''), a };
  }

  /**
   * Design-token audit of everything visible on the page (not just the viewport): how many distinct font sizes,
   * line heights, letter spacings, weights, colours, radii and shadows are in use, with an example element each,
   * plus colours outside the palette (qa.config({ palette }), or the site's :root colour tokens by default).
   * Use it to judge consistency, then look at the examples. Many distinct values = no system, or drift.
   */
  function audit({ palette = config.palette } = {}) {
    const tally = {};
    const off = {};
    const pal = paletteMap(palette);
    const add = (k, v, el) => {
      if (v == null || v === '') return;
      tally[k] ||= {};
      tally[k][v] ||= { n: 0, eg: desc(el) };
      tally[k][v].n++;
    };
    const color = (k, c, el) => {
      const h = toHex(c);
      if (!h) return;
      add(k, h.a < 1 ? `${h.hex} @${+h.a.toFixed(2)}` : h.hex, el);
      if (pal && !pal[h.hex]) (off[h.hex] ||= []).push(desc(el));
    };
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (directText(el)) {
        add('fontFamily', cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(), el);
        add('fontSize', cs.fontSize, el);
        add('fontWeight', cs.fontWeight, el);
        add('lineHeight', cs.lineHeight, el);
        add('letterSpacing', cs.letterSpacing, el);
        color('textColor', cs.color, el);
      }
      color('background', cs.backgroundColor, el);
      if (cs.borderRadius && cs.borderRadius !== '0px') add('radius', cs.borderRadius, el);
      if (cs.boxShadow && cs.boxShadow !== 'none') add('shadow', cs.boxShadow, el);
    }
    const sorted = (o) =>
      Object.entries(o)
        .sort((a, b) => b[1].n - a[1].n)
        .map(([v, { n, eg }]) => ({ v, n, eg }));
    const out = Object.fromEntries(Object.entries(tally).map(([k, o]) => [k, sorted(o)]));
    out.distinct = Object.fromEntries(Object.entries(tally).map(([k, o]) => [k, Object.keys(o).length]));
    out.palette = pal ? `${Object.keys(pal).length} colours (${palette ? 'qa.config' : ':root tokens'})` : 'none: no palette given and no :root colour tokens found';
    out.offPalette = Object.entries(off)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([hex, els]) => ({ hex, n: els.length, eg: els.slice(0, 3) }));
    return out;
  }

  // CSS custom properties declared on :root / html in same-origin (readable) stylesheets.
  function rootVars() {
    const vars = {};
    for (const sheet of document.styleSheets) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue; // cross-origin sheet
      }
      const walk = (list) => {
        for (const r of list) {
          if (r.cssRules && !r.selectorText) walk(r.cssRules); // @media, @layer, @supports
          if (!r.selectorText || !/(^|,)\s*(:root|html)\b/.test(r.selectorText)) continue;
          for (const p of r.style) if (p.startsWith('--')) vars[p] = r.style.getPropertyValue(p).trim();
        }
      };
      walk(rules);
    }
    return vars;
  }

  // Resolve any CSS colour (hex, rgb, hsl, named, oklch...) to #rrggbb through the browser.
  function colourHex(value) {
    const probe = document.createElement('i');
    probe.style.color = '';
    probe.style.color = value;
    if (!probe.style.color) return null;
    document.documentElement.appendChild(probe);
    const h = toHex(getComputedStyle(probe).color);
    probe.remove();
    return h ? h.hex : null;
  }

  function paletteMap(palette) {
    if (palette) {
      if (Array.isArray(palette)) return Object.fromEntries(palette.map((c) => [colourHex(c) || c.toLowerCase(), c]));
      return Object.fromEntries(Object.entries(palette).map(([c, name]) => [colourHex(c) || c.toLowerCase(), name]));
    }
    const fromTokens = tokens().colours;
    // Fewer than 4 colour tokens isn't a palette (e.g. Tailwind v3 keeps its colours in the config):
    // then there's no palette to compare against until you set one with qa.config({ palette }).
    if (Object.keys(fromTokens).length < 4) return null;
    const map = Object.fromEntries(Object.entries(fromTokens).map(([name, hex]) => [hex, name]));
    map['#ffffff'] ||= 'white';
    map['#000000'] ||= 'black';
    return map;
  }

  /**
   * The site's own design tokens, read from CSS custom properties on :root: colours (resolved to hex),
   * font stacks, and everything else. A starting point for the brand system in context.md, and the
   * default palette for audit(). Tailwind v4, Webflow, WordPress block themes and most design systems
   * declare their tokens this way; Tailwind v3 and CSS-in-JS often don't (then read the config or code).
   */
  function tokens() {
    const vars = rootVars();
    const colours = {};
    const fonts = {};
    const other = {};
    for (const [k, v] of Object.entries(vars)) {
      if (/^--tw-/.test(k)) continue; // Tailwind's internal plumbing
      const hex = !/var\(/.test(v) && /^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(v) ? colourHex(v) : null;
      if (hex) colours[k] = hex;
      else if (/font|family|typeface/i.test(k)) fonts[k] = v;
      else other[k] = v;
    }
    return { count: Object.keys(vars).length, colours, fonts, other: Object.fromEntries(Object.entries(other).slice(0, 80)) };
  }

  /** What the page is built with, from globals, attributes and resource URLs. Clues, not proof. */
  function stack() {
    const w = window;
    const html = document.documentElement;
    const res = performance.getEntriesByType('resource').map((r) => r.name);
    const has = (re) => res.some((u) => re.test(u));
    const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.content;
    const found = [];
    const add = (cond, name) => cond && found.push(name);
    add(w.__NEXT_DATA__ || document.getElementById('__next') || has(/\/_next\//), 'Next.js');
    add(w.__NUXT__ || document.getElementById('__nuxt') || has(/\/_nuxt\//), 'Nuxt');
    add(document.querySelector('[data-reactroot]') || [...document.querySelectorAll('body > div')].some((d) => Object.keys(d).some((k) => k.startsWith('__react'))), 'React');
    add(w.__VUE__ || document.querySelector('[data-v-app],[data-server-rendered]'), 'Vue');
    add(document.querySelector('[class*="svelte-"]') || w.__SVELTEKIT_PAYLOAD__ || has(/\/_app\/immutable\//), 'Svelte/SvelteKit');
    add(document.querySelector('astro-island,[data-astro-cid]') || has(/\/_astro\//), 'Astro');
    add(w.___gatsby || document.getElementById('___gatsby'), 'Gatsby');
    add(w.ng || document.querySelector('[ng-version]'), 'Angular');
    add(has(/\/@vite\/|\/assets\/index-[\w-]+\.js/), 'Vite build');
    add(has(/wp-content|wp-includes/) || /wordpress/i.test(meta('generator') || ''), 'WordPress');
    add(html.hasAttribute('data-wf-page') || has(/webflow/), 'Webflow');
    add(has(/framerusercontent|framer\.com/) || document.querySelector('[data-framer-name]'), 'Framer');
    add(w.Shopify || has(/cdn\.shopify\.com/), 'Shopify');
    add(has(/squarespace/) || w.Static?.SQUARESPACE_CONTEXT, 'Squarespace');
    add(has(/wixstatic|parastorage/) || w.wixBiSession, 'Wix');
    add(w.gsap, 'GSAP');
    add(w.ScrollTrigger || document.querySelector('.pin-spacer'), 'GSAP ScrollTrigger (pinned sections)');
    add(html.classList.contains('lenis') || w.lenisVersion, 'Lenis smooth scroll');
    add(document.querySelector('[data-scroll-container]') || html.classList.contains('has-scroll-smooth'), 'Locomotive Scroll');
    add(document.querySelector('[data-framer-appear-id],[style*="--framer"]'), 'Framer Motion / appear effects');
    add(w.Swiper || document.querySelector('.swiper'), 'Swiper');
    add(w.THREE || document.querySelector('canvas[data-engine*="three"]'), 'three.js');
    add([...document.querySelectorAll('canvas')].some((c) => c.getContext && c.width > 200), 'canvas (WebGL/2D)');
    add(w.jQuery, 'jQuery');
    add(w.gtag || w.dataLayer || has(/googletagmanager|google-analytics/), 'Google Analytics/Tag Manager');
    add(has(/plausible\.io/), 'Plausible');
    add(has(/vercel-insights|\/_vercel\/insights|va\.vercel-scripts/), 'Vercel Analytics');
    add(w.posthog || has(/posthog/), 'PostHog');
    add(w.hj || has(/hotjar/), 'Hotjar');
    add(w.fbq || has(/connect\.facebook\.net/), 'Meta Pixel');
    add(w.Intercom || has(/intercom/), 'Intercom');
    add(w.$crisp || has(/crisp\.chat/), 'Crisp chat');
    add(w.HubSpotConversations || has(/hs-scripts|hsforms|hubspot/), 'HubSpot');
    add(w.OneTrust || has(/cookielaw|onetrust/), 'OneTrust consent');
    add(w.Cookiebot || has(/cookiebot/), 'Cookiebot');
    add(has(/recaptcha|hcaptcha|challenges\.cloudflare/), 'CAPTCHA');
    add(has(/js\.stripe\.com/), 'Stripe');
    add(has(/fonts\.googleapis|fonts\.gstatic/), 'Google Fonts');
    add(has(/use\.typekit|p\.typekit/), 'Adobe Fonts');
    return {
      found,
      generator: meta('generator') || null,
      scripts: document.scripts.length,
      thirdPartyOrigins: [...new Set(res.map((u) => { try { return new URL(u).origin; } catch { return null; } }).filter((o) => o && o !== location.origin))].slice(0, 40),
    };
  }

  /**
   * Fixed and sticky layers (headers, bars, cookie banners, chat bubbles: the usual suspects for covering
   * content), whether scrolling is locked, CSS/Web animations running, and autoplaying media.
   */
  function layers() {
    const fixed = [];
    for (const el of document.body.querySelectorAll('*')) {
      const pos = getComputedStyle(el).position;
      if ((pos === 'fixed' || pos === 'sticky') && visible(el)) {
        const r = el.getBoundingClientRect();
        fixed.push({ el: desc(el), position: pos, z: getComputedStyle(el).zIndex, rect: round(r), coversViewport: r.width >= vw() * 0.9 && r.height >= vh() * 0.9 });
      }
    }
    const lock = (el) => {
      const cs = getComputedStyle(el);
      return /hidden|clip/.test(cs.overflowY) || cs.position === 'fixed';
    };
    const anims = document.getAnimations ? document.getAnimations() : [];
    return {
      scrollLocked: lock(document.documentElement) || lock(document.body),
      htmlClasses: document.documentElement.className.toString().slice(0, 200),
      fixed: fixed.slice(0, 40),
      runningAnimations: anims.filter((a) => a.playState === 'running').length,
      infiniteAnimations: anims.filter((a) => a.effect?.getTiming?.().iterations === Infinity).slice(0, 20).map((a) => desc(a.effect?.target)),
      autoplayMedia: [...document.querySelectorAll('video[autoplay],audio[autoplay]')].map((m) => ({ el: desc(m), muted: m.muted, controls: m.controls })),
      iframes: [...document.querySelectorAll('iframe')].map((f) => f.src.slice(0, 100)),
    };
  }

  function outline() {
    const name = (el) =>
      el.getAttribute('aria-label') ||
      (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby'))?.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)) ||
      '';
    return {
      url: location.href,
      title: document.title,
      lang: document.documentElement.lang,
      description: document.querySelector('meta[name="description"]')?.content,
      canonical: document.querySelector('link[rel="canonical"]')?.href,
      robots: document.querySelector('meta[name="robots"]')?.content,
      viewport: document.querySelector('meta[name="viewport"]')?.content,
      og: Object.fromEntries([...document.querySelectorAll('meta[property^="og:"],meta[name^="twitter:"]')].map((m) => [m.getAttribute('property') || m.getAttribute('name'), m.content])),
      jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((sc) => {
        try {
          const j = JSON.parse(sc.textContent);
          return [].concat(j['@graph'] || j).map((x) => x['@type']).join(', ');
        } catch {
          return 'INVALID JSON-LD';
        }
      }),
      headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => ({
        level: Number(h.tagName[1]),
        text: (h.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 90),
        visible: visible(h),
      })),
      landmarks: [...document.querySelectorAll('header,nav,main,aside,footer,section,[role="dialog"],[role="region"]')].map(
        (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''} ${name(el)}`.trim(),
      ),
      images: [...document.images].map((i) => ({ src: i.currentSrc.slice(-70), alt: i.getAttribute('alt') })),
      links: [...document.querySelectorAll('a[href]')].map((a) => ({
        text: (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50),
        href: a.getAttribute('href'),
        target: a.target || undefined,
        rel: a.rel || undefined,
      })),
      forms: [...document.querySelectorAll('form')].map((f) => ({
        el: desc(f),
        action: f.getAttribute('action'),
        method: f.method,
        fields: [...f.elements].filter((e) => e.name || e.id).map((e) => `${e.tagName.toLowerCase()}${e.type ? `[${e.type}]` : ''} ${e.name || e.id}${e.required ? '*' : ''}`),
      })),
    };
  }

  const STYLE_PROPS = [
    'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-transform', 'text-wrap-mode', 'text-wrap-style',
    'white-space', 'color', 'background-color', 'opacity', 'padding', 'margin', 'gap', 'border-radius', 'width', 'height', 'max-width',
    'position', 'z-index', 'transform', 'mix-blend-mode', 'cursor',
  ];

  function styles(target, props = STYLE_PROPS, nth = 0) {
    const el = target instanceof Element ? target : document.querySelectorAll(target)[nth];
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { el: desc(el), rect: round(el.getBoundingClientRect()), ...Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)])) };
  }

  function fonts() {
    if (!document.fonts) return { supported: false };
    // Google Fonts splits each face into unicode-range subsets; a face counts as loaded if any subset is.
    const faces = {};
    for (const f of document.fonts) {
      const k = `${f.family.replace(/["']/g, '')} ${f.weight}${f.style === 'normal' ? '' : ' ' + f.style}`;
      faces[k] = faces[k] === 'loaded' || f.status === 'loaded' ? 'loaded' : f.status;
    }
    return {
      status: document.fonts.status,
      faces,
      inUse: [...new Set([...document.querySelectorAll('body *')].filter((e) => directText(e) && visible(e)).map((e) => getComputedStyle(e).fontFamily.split(',')[0].replace(/["']/g, '').trim()))],
    };
  }

  // ---------------------------------------------------------------- performance

  const perfLog = { shifts: [], loaf: [], longtasks: [], events: [], lcp: [] };
  const observe = (type, fn, opts = {}) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe({ type, buffered: true, ...opts });
    } catch {
      // unsupported entry type in this browser
    }
  };
  observe('layout-shift', (e) =>
    perfLog.shifts.push({
      t: Math.round(e.startTime),
      value: +e.value.toFixed(4),
      input: e.hadRecentInput,
      sources: (e.sources || []).map((s) => ({ el: desc(s.node), from: round(s.previousRect), to: round(s.currentRect) })),
    }),
  );
  observe('long-animation-frame', (e) =>
    perfLog.loaf.push({
      t: Math.round(e.startTime),
      ms: Math.round(e.duration),
      blockingMs: Math.round(e.blockingDuration || 0),
      scripts: (e.scripts || []).slice(0, 3).map((s) => `${s.invoker || s.name} ${Math.round(s.duration)}ms`),
    }),
  );
  observe('longtask', (e) => perfLog.longtasks.push({ t: Math.round(e.startTime), ms: Math.round(e.duration) }));
  observe(
    'event',
    (e) => {
      if (e.duration >= 40) perfLog.events.push({ t: Math.round(e.startTime), name: e.name, ms: Math.round(e.duration), target: desc(e.target) });
    },
    { durationThreshold: 40 },
  );
  observe('largest-contentful-paint', (e) => perfLog.lcp.push({ t: Math.round(e.startTime), size: e.size, el: desc(e.element) }));

  /** Performance since `since` (ms, from qa.now()). cls = sum of shifts without recent input in that window. */
  function perf(since = 0) {
    const f = (a) => a.filter((e) => e.t >= since);
    const shifts = f(perfLog.shifts);
    const loaf = f(perfLog.loaf);
    return {
      window: { from: Math.round(since), to: Math.round(performance.now()) },
      cls: +shifts.filter((s) => !s.input).reduce((a, s) => a + s.value, 0).toFixed(4),
      shifts: [...shifts].sort((a, b) => b.value - a.value).slice(0, 12),
      loafOver50: loaf.filter((e) => e.ms > 50).length,
      loafWorst: [...loaf].sort((a, b) => b.ms - a.ms).slice(0, 8),
      longtasks: f(perfLog.longtasks).length,
      slowEvents: [...f(perfLog.events)].sort((a, b) => b.ms - a.ms).slice(0, 8),
      lcp: perfLog.lcp.at(-1) || null,
    };
  }

  window.qa = {
    annotate,
    clear,
    lastLines,
    overflow,
    clipped,
    targets,
    covered,
    pointerOnly,
    audit,
    outline,
    styles,
    fonts,
    perf,
    now: () => performance.now(),
    external: () => external,
    guarded: () => window.__qaGuard || { patched: 0, note: 'not opened through harness.open(): script navigations to mailto:/tel: are NOT guarded' },
    tokens,
    stack,
    layers,
    config: (opts = {}) => Object.assign(config, opts),
    desc,
    visible,
    rectOf: (t, nth) => round(rectOf(t, nth)),
    SEV,
  };
})();
