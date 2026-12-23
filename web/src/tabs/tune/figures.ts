// Drawings of what each Tune slider changes, redrawn as it moves (SVG, viewBox
// 120 x 72; ground at y 66, the wheel's centre at y 58). Built from numbers
// only, so the markup is safe to insert.

import type { SpeedCurve } from "../../lib/types";
import { curveAt, seconds } from "../../lib/settings.svelte";

export interface Figure { svg: string; cap: string }
/** A setting's value, and where it sits between its slider's ends (0..1). */
export type Look = (key: string) => { v: number; t: number };

const f1 = (n: number) => Math.round(n * 10) / 10;
const R = Math.PI / 180;

function head(x: number, y: number, ang: number, cls: string): string {  // ang: direction of travel, radians
  const h = 5.5, p = (s: number) => `${f1(x - h * Math.cos(ang + s))} ${f1(y - h * Math.sin(ang + s))}`;
  return `<path class="${cls}" d="M${p(-0.5)}L${f1(x)} ${f1(y)}L${p(0.5)}"/>`;
}
function arrow(x1: number, y1: number, x2: number, y2: number, cls = "fx"): string {
  if (Math.hypot(x2 - x1, y2 - y1) < 2) return "";
  return `<path class="${cls}" d="M${f1(x1)} ${f1(y1)}L${f1(x2)} ${f1(y2)}"/>` + head(x2, y2, Math.atan2(y2 - y1, x2 - x1), cls);
}
/** Arc round (cx, cy) from a0 to a1 (degrees, 0 = up, clockwise), with an arrowhead at a1. */
function arc(cx: number, cy: number, r: number, a0: number, a1: number, cls = "fx", tip = true): string {
  if (Math.abs(a1 - a0) < 2) return "";
  const pt = (a: number) => [cx + r * Math.sin(a * R), cy - r * Math.cos(a * R)];
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1), cw = a1 > a0;
  const d = `M${f1(x0)} ${f1(y0)}A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${cw ? 1 : 0} ${f1(x1)} ${f1(y1)}`;
  return `<path class="${cls}" d="${d}"/>` + (tip ? head(x1, y1, a1 * R + (cw ? 0 : Math.PI), cls) : "");
}
const gnd = `<path class="gnd" d="M4 66.5H116"/>`;
/** The robot from the side, leaning `ang` degrees (forwards is right). */
const side = (x: number, ang = 0, cls = "") => `<g class="${cls}"><g transform="rotate(${f1(ang)} ${x} 58)">`
  + `<rect class="body" x="${x - 6}" y="16" width="12" height="40" rx="4"/></g><circle class="wheel" cx="${x}" cy="58" r="8"/></g>`;
/** The robot from above, pointing `ang` degrees (0 = up). */
const above = (x: number, y: number, ang = 0, cls = "") => `<g class="${cls}" transform="rotate(${f1(ang)} ${x} ${y})">`
  + `<rect class="wheel" x="${x - 17}" y="${y - 9}" width="6" height="18" rx="2"/><rect class="wheel" x="${x + 11}" y="${y - 9}" width="6" height="18" rx="2"/>`
  + `<rect class="body" x="${x - 10}" y="${y - 7}" width="20" height="14" rx="3"/><path class="nose" d="M${x} ${y - 7}V${y - 15}"/></g>`;
const num = (n: number) => String(Number(n.toFixed(3)));

const FIGS: Record<string, (look: Look) => Figure> = {
  kTilt: (l) => ({ svg: gnd + `<path class="ref" d="M50 58V12"/>` + side(50, 14) + arc(50, 58, 34, 0, 14, "dist", false)
    + arrow(60, 58, 60 + 50 * l("kTilt").t, 58), cap: "Leans → the wheels drive under it" }),
  kRate: (l) => ({ svg: gnd + side(46, 10) + arc(46, 58, 50, -4, 22, "dist") + arc(46, 58, 40, 22, 22 - 40 * l("kRate").t),
    cap: "Falling fast → pushes back harder" }),
  kSpeed: (l) => ({ svg: gnd + side(64) + arrow(76, 40, 104, 40, "dist") + arrow(52, 40, 52 - 44 * l("kSpeed").t, 40),
    cap: "Rolling away → slows it" }),
  kPos: (l) => ({ svg: gnd + `<path class="ref" d="M30 70V8"/>` + side(30, 0, "ghost") + side(84) + arrow(72, 30, 72 - 40 * l("kPos").t, 30),
    cap: "Moved from the start → back to it" }),
  trim: (l) => {
    const v = l("trim").v, a = v * 3;
    return { svg: gnd + `<path class="ref" d="M60 58V8"/>` + side(60, a) + arc(60, 58, 36, 0, a, "fx", false)
      + `<text class="v" x="${a >= 0 ? 66 : 8}" y="14">${v > 0 ? "+" : ""}${num(v)}°</text>`, cap: "Stands still at this tilt" };
  },
  kYawRate: (l) => ({ svg: above(60, 38) + arc(60, 38, 25, -50, 30, "dist") + arc(60, 38, 31, 30, 30 - 80 * l("kYawRate").t),
    cap: "Spinning → resists it" }),
  kHeading: (l) => ({ svg: `<path class="ref" d="M60 38V4"/>` + above(60, 38, 35) + arc(60, 38, 30, 35, 35 - 33 * l("kHeading").t),
    cap: "Off course → turns back" }),
  vMax: (l) => {
    const v = l("vMax").v;
    return { svg: gnd + side(22) + arrow(36, 36, 36 + 76 * Math.min(1, v / 1.5), 36) + `<text class="v" x="38" y="28">${num(v)} m/s</text>`,
      cap: "Speed at full stick" };
  },
  accel: (l) => {
    const T = 3, x0 = 12, w = 100, y0 = 58, h = 46, top = Math.min(1.5, Math.max(l("vMax").v, 0.05)), a = Math.max(l("accel").v, 0.01);
    const tr = top / a, xr = x0 + w * Math.min(tr, T) / T, yr = y0 - h * top / 1.5 * Math.min(1, T / tr);
    return { svg: `<path class="gnd" d="M${x0} 8V${y0}H${x0 + w + 4}"/><path class="ref" d="M${x0} ${f1(y0 - h * top / 1.5)}H${x0 + w}"/>`
      + `<path class="fx" d="M${x0} ${y0}L${f1(xr)} ${f1(yr)}${tr < T ? `H${x0 + w}` : ""}"/><text x="${x0 - 2}" y="69">0</text><text x="${x0 + w - 10}" y="69">3 s</text>`,
      cap: tr <= 10 ? `Top speed in ${tr.toFixed(1)} s` : "Slowly to top speed" };
  },
  brake: (l) => {
    const T = 3, x0 = 12, w = 100, y0 = 58, h = 46, top = Math.min(1.5, Math.max(l("vMax").v, 0.05)), a = Math.max(l("brake").v, 0.01);
    const lead = 0.5, tr = top / a, y = f1(y0 - h * top / 1.5), end = Math.min(T, lead + tr), left = Math.max(0, 1 - (T - lead) / tr);
    return { svg: `<path class="gnd" d="M${x0} 8V${y0}H${x0 + w + 4}"/><path class="ref" d="M${x0} ${y}H${x0 + w}"/>`
      + `<path class="fx" d="M${x0} ${y}H${f1(x0 + w * lead / T)}L${f1(x0 + w * end / T)} ${f1(y0 - h * top / 1.5 * left)}${end < T ? `H${x0 + w}` : ""}"/>`
      + `<text x="${x0 - 2}" y="69">0</text><text x="${x0 + w - 10}" y="69">3 s</text>`,
      cap: tr <= 10 ? `Stops in ${tr.toFixed(1)} s` : "Slowly to a stop" };
  },
  turnMax: (l) => {
    const v = l("turnMax").v, a = Math.min(v, 359);
    return { svg: above(60, 38, a, "ghost") + above(60, 38) + arc(60, 38, 30, 0, a) + `<text class="v" x="4" y="12">${num(v)}°</text>`,
      cap: "Turns this far in 1 s" };
  },
  iMax: (l) => {
    const v = l("iMax").v, y = 64 - 52 * Math.min(1, v / 2);
    return { svg: `<path class="gnd" d="M8 64.5H112"/><rect class="bar" x="40" y="${f1(y)}" width="40" height="${f1(64 - y)}"/>`
      + `<rect x="40" y="12" width="40" height="52" class="ref"/><path class="fx" d="M30 ${f1(y)}H90"/>`
      + `<text class="v" x="92" y="${f1(y + 3)}">${num(v)} A</text><text x="84" y="18">2 A</text>`, cap: "The most each wheel gets" };
  },
  engage: (l) => {
    const v = l("engage").v, e = Math.min(v * 3, 80), r = 52, pt = (a: number) => `${f1(60 + r * Math.sin(a * R))} ${f1(58 - r * Math.cos(a * R))}`;
    return { svg: gnd + `<path class="zone" d="M60 58L${pt(-e)}A${r} ${r} 0 0 1 ${pt(e)}Z"/>` + side(60)
      + `<text class="v" x="${f1(Math.min(96, 66 + r * Math.sin(e * R)))}" y="16">±${num(v)}°</text>`, cap: "Takes over inside this" };
  },
};

/** The speed curve: how the speed target gets to what was asked. */
export function curveFigure(c: SpeedCurve): Figure {
  const line = Array.from({ length: 41 }, (_, i) => `${i ? "L" : "M"}${f1(12 + 72 * i / 40)} ${f1(58 - 46 * curveAt(c, i / 40))}`).join("");
  return { svg: `<path class="gnd" d="M12 6V58H116"/><path class="ref" d="M12 12H84V58"/>`
    + `<path class="fx"${c.on ? "" : ` style="opacity:.4"`} d="${c.on ? line : "M12 58V12"}H114"/><text x="8" y="69">0</text>`
    + (c.on ? `<text class="v" x="70" y="69">${seconds(c.t)}</text>` : ""),
    cap: c.on ? "Speed follows the lean" : "Speed doesn't wait" };
}

export const hasFigure = (key: string) => key in FIGS;
export const figure = (key: string, look: Look): Figure | null => (FIGS[key] ? FIGS[key](look) : null);
