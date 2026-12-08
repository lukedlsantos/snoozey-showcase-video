// plan.mjs: the planned cursor path, in take time, built from the config's "hovers" and the rects
// that record.mjs measured (take/desk.json "rects.hovers"). Imported by record.mjs, capture.mjs and
// render.mjs; not run on its own.
//
// The rule: one calm glide to each target (zero speed at both ends, a soft arc), then the cursor stays
// still for holdSeconds, then a short glide out of the way. No wobble, no wandering.
//
// planFor(rects, cfg) returns:
//   at(t)        -> [x, y] viewport position at take time t
//   inRange(t)   -> true while a hover (glide in, hold, glide out) is under way
//   handAt(t, p) -> true when the cursor at p sits on the hovered element during its hover (hand cursor)
import { cio, sine } from './lib.mjs';

/** One glide from A to B over [t0, t0+d] with a soft arc, zero speed at both ends. */
export const glide = (t0, d, A, B, arc = 0) => (t) => {
  const p = Math.min(1, Math.max(0, (t - t0) / d)), e = cio(p) * 0.5 + sine(p) * 0.5;
  return [A[0] + (B[0] - A[0]) * e, A[1] + (B[1] - A[1]) * e - arc * Math.sin(Math.PI * e)];
};

export const OUT_SECONDS = 0.9;
export const restPoint = (vw, vh) => [vw * 0.82, vh * 0.85];
const parkPoint = (vw, vh) => [vw * 0.92, vh * 0.87];

export function planFor(rects, cfg) {
  const { width: vw, height: vh } = cfg.viewport;
  const list = (rects && rects.hovers) || [];
  const segs = [];   // { t0, t1, fn, rect, h0, h1 }
  let pos = restPoint(vw, vh);
  cfg.hovers.map((hv, i) => ({ hv, i })).sort((p, q) => p.hv.startAt - q.hv.startAt).forEach(({ hv, i }) => {
    const R = list[i]; if (!R) return;
    const target = [R.x + hv.offset[0], R.y + hv.offset[1]];
    const land = hv.startAt + hv.glideSeconds, holdEnd = land + hv.holdSeconds, park = parkPoint(vw, vh);
    const gin = glide(hv.startAt, hv.glideSeconds, pos, target, 16), gout = glide(holdEnd, OUT_SECONDS, target, park);
    segs.push({ t0: hv.startAt, t1: holdEnd + OUT_SECONDS, rect: R, h0: hv.startAt, h1: holdEnd + 0.1, fn: (t) => (t < holdEnd ? gin(t) : gout(t)), from: pos, to: park });
    pos = park;
  });
  const at = (t) => {
    let last = restPoint(vw, vh);
    for (const s of segs) { if (t < s.t0) return s.from; if (t <= s.t1) return s.fn(t); last = s.to; }
    return last;
  };
  const inR = (R, x, y) => R && x >= R.l && x <= R.r && y >= R.t && y <= R.b;
  return {
    at,
    inRange: (t) => segs.some((s) => t >= s.t0 && t <= s.t1),
    handAt: (t, [x, y]) => segs.some((s) => t >= s.h0 && t <= s.h1 && inR(s.rect, x, y)),
  };
}
