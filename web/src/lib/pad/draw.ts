// Draws a controller as SVG: a port of OpenController's art.rs (MIT; see
// vendor/opencontroller). Triggers behind the bumpers, the body and what is
// set into it, the sticks, then the buttons. Each input is a <g data-b> with
// its standard button number, so PadView lights them the same way for every
// controller.
import { buttonNames, FACE, inputOf, type Look } from "./looks.svelte";

const r1 = (x: number) => Math.round(x * 10) / 10;

/** Extent of an absolute path (M, L, H, V, C, Q, Z): control points count, near enough. */
function pathBox(d: string): [number, number, number, number] {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  const X = (x: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); };
  const Y = (y: number) => { y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  for (const [, c, args] of d.matchAll(/([MLHVCQZ])([^MLHVCQZ]*)/g)) {
    const v = (args.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (c === "H") v.forEach(X);
    else if (c === "V") v.forEach(Y);
    else for (let i = 0; i + 1 < v.length; i += 2) { X(v[i]); Y(v[i + 1]); }
  }
  return [x0, y0, x1, y1];
}

/** The small marks on buttons, in a circle of radius r at x, y. */
function iconMark(name: string, x: number, y: number, r: number): string {
  const line = (a: number, b: number, c: number, d: number) => `M${r1(a)} ${r1(b)}L${r1(c)} ${r1(d)}`;
  const rect = (a: number, b: number, w: number, h: number) => `M${r1(a)} ${r1(b)}h${r1(w)}v${r1(h)}h${r1(-w)}Z`;
  const ring = (rr: number, cx = x) =>
    `M${r1(cx - rr)} ${r1(y)}a${r1(rr)} ${r1(rr)} 0 1 0 ${2 * r1(rr)} 0a${r1(rr)} ${r1(rr)} 0 1 0 ${-2 * r1(rr)} 0Z`;
  const stroke = (d: string, w = 1) => `<path class="ic" d="${d}" stroke-width="${w}"/>`;
  const fill = (d: string) => `<path class="icf" d="${d}"/>`;
  switch (name) {
    case "minus": return fill(rect(x - r * .45, y - r * .11, r * .9, r * .22));
    case "plus": return fill(rect(x - r * .45, y - r * .11, r * .9, r * .22) + rect(x - r * .11, y - r * .45, r * .22, r * .9));
    case "square": return fill(rect(x - r * .36, y - r * .36, r * .72, r * .72));
    case "ps": return stroke(ring(r * .5));
    case "ring": return stroke(ring(r * .74));
    case "capture": return stroke(ring(r * .46)) + fill(ring(r * .1));
    case "home": return fill(`M${r1(x)} ${r1(y - r * .5)}L${r1(x + r * .5)} ${r1(y - r * .05)}H${r1(x + r * .32)}V${r1(y + r * .45)}`
      + `H${r1(x - r * .32)}V${r1(y - r * .05)}H${r1(x - r * .5)}Z`);
    case "menu": return stroke([-.28, 0, .28].map((k) => line(x - r * .42, y + r * k, x + r * .42, y + r * k)).join(""));
    case "view": return stroke(rect(x - r * .42, y - r * .12, r * .55, r * .44) + rect(x - r * .13, y - r * .32, r * .55, r * .44));
    case "share": return stroke(line(x, y - r * .4, x, y + r * .12) + line(x - r * .2, y - r * .2, x, y - r * .4) + line(x + r * .2, y - r * .2, x, y - r * .4)
      + `M${r1(x - r * .42)} ${r1(y)}V${r1(y + r * .36)}H${r1(x + r * .42)}V${r1(y)}`);
    case "xbox": return stroke(ring(r * .62) + line(x - r * .36, y - r * .36, x + r * .36, y + r * .36)
      + line(x + r * .36, y - r * .36, x - r * .36, y + r * .36), 1.2);
    case "left": case "right": {
      const s = name === "left" ? -r : r;
      return fill(`M${r1(x - s * .3)} ${r1(y - r * .42)}L${r1(x + s * .45)} ${r1(y)}L${r1(x - s * .3)} ${r1(y + r * .42)}Z`);
    }
    case "dots": return fill([-.4, 0, .4].map((d) => ring(r * .14, x + r * d)).join(""));
    case "mic": return fill(rect(x - r * .5, y - r * .12, r, r * .24));
    case "star": {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const a = -Math.PI / 2 + i * Math.PI / 5, rr = r * .55 * (i % 2 ? .45 : 1);
        return `${r1(x + rr * Math.cos(a))} ${r1(y + rr * Math.sin(a))}`;
      });
      return fill(`M${pts.join("L")}Z`);
    }
    default: return "";
  }
}

/** PlayStation's cross, circle, square and triangle. */
function psMark(face: number, x: number, y: number, r: number): string {
  const q = r / 10.5, k = r1(3.6 * q);
  return [
    `<path class="ic" d="M${r1(x - k)} ${r1(y - k)}L${r1(x + k)} ${r1(y + k)}M${r1(x + k)} ${r1(y - k)}L${r1(x - k)} ${r1(y + k)}"/>`,
    `<circle class="ic" cx="${x}" cy="${y}" r="${r1(4 * q)}"/>`,
    `<rect class="ic" x="${r1(x - k)}" y="${r1(y - k)}" width="${2 * k}" height="${2 * k}"/>`,
    `<path class="ic" d="M${r1(x)} ${r1(y - 4.4 * q)}L${r1(x + 4.4 * q)} ${r1(y + 3 * q)}H${r1(x - 4.4 * q)}Z"/>`,
  ][face];
}

let seq = 0;
export function padSvg(l: Look): string {
  const id = `pd${++seq}`, set = l.glyphs ?? "xbox", face = FACE[set] ?? FACE.xbox, names = buttonNames(l);
  const group = (i: number | null, inner: string) =>
    i === null ? `<g class="fixed">${inner}</g>` : `<g data-b="${i}"><title>${names[i]}</title>${inner}</g>`;
  // Cropped to the controller, so a flat handheld isn't lost in a tall box.
  const ext = [l.body, ...(l.triggers ?? []), ...(l.bumpers ?? [])].map(pathBox), margin = 4;
  const vx = Math.min(...ext.map((e) => e[0])) - margin, vy = Math.min(...ext.map((e) => e[1])) - margin;
  const vw = Math.max(...ext.map((e) => e[2])) + margin - vx, vh = Math.max(...ext.map((e) => e[3])) + margin - vy;
  let s = `<svg viewBox="${r1(vx)} ${r1(vy)} ${r1(vw)} ${r1(vh)}" role="img" aria-label="${l.name}">`
    + `<defs><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1">`
    + `<stop offset="0" stop-color="var(--pad-top)"/><stop offset="1" stop-color="var(--pad-bottom)"/></linearGradient></defs>`;
  (l.triggers ?? []).forEach((d, k) => {
    const [x0, y0, x1, y1] = pathBox(d);
    s += `<clipPath id="${id}t${k}"><path d="${d}"/></clipPath>` + group(6 + k, `<path class="k" d="${d}"/>`
      + `<rect class="tf" clip-path="url(#${id}t${k})" x="${x0}" y="${y1}" width="${r1(x1 - x0)}" height="0" data-y0="${y0}" data-y1="${y1}"/>`);
  });
  (l.bumpers ?? []).forEach((d, k) => { s += group(4 + k, `<path class="k" d="${d}"/>`); });
  s += `<path class="body" d="${l.body}" fill="url(#${id}g)"/>`;
  for (const p of l.panels ?? []) if (p.style !== "print") s += `<path class="pn ${p.style}" d="${p.d}"/>`;
  for (const [x, y, r] of l.dots ?? []) s += `<circle class="dot" cx="${x}" cy="${y}" r="${r}"/>`;
  if (l.touchpad) s += group(17, `<path class="k" d="${l.touchpad}"/>`);
  for (const p of l.panels ?? []) if (p.style === "print") s += `<path class="pn print" d="${p.d}"/>`;
  (l.sticks ?? []).slice(0, 2).forEach((st, k) => {
    const [x, y, cap] = st.circle, well = st.well ?? cap * 1.3, reach = Math.max(well - cap, cap * .25) * .8;
    if (st.ring) s += `<circle class="ring" data-s="${k}" cx="${x}" cy="${y}" r="${st.ring[0]}" stroke-width="${Math.max(1, st.ring[1])}"/>`;
    s += `<circle class="well" cx="${x}" cy="${y}" r="${well}"/><g class="nubg" data-s="${k}" data-reach="${r1(reach)}">`
      + group(10 + k, `<circle class="k" cx="${x}" cy="${y}" r="${cap}"/><circle class="cap2" cx="${x}" cy="${y}" r="${r1(cap * .62)}"/>`) + `</g>`;
  });
  for (const b of l.buttons ?? []) {
    const i = inputOf(l, b), fi = ["south", "east", "west", "north"].indexOf(b.input);
    let shape: string, x: number, y: number, r: number;
    if (b.circle) {
      [x, y, r] = b.circle;
      shape = `<circle class="k" cx="${x}" cy="${y}" r="${r}"/>`;
    } else {
      const [x0, y0, x1, y1] = pathBox(b.d!);
      [x, y, r] = [(x0 + x1) / 2, (y0 + y1) / 2, Math.min(x1 - x0, y1 - y0) / 2 * .9];
      shape = `<path class="k" d="${b.d}"/>`;
    }
    let mark = b.mark ? `<path class="icf" transform="translate(${r1(x)} ${r1(y)}) scale(${r1(r * 1.4)})" d="${b.mark}"/>`
      : b.icon ? iconMark(b.icon, x, y, r) : "";
    if (fi >= 0 && b.circle && set === "ps") {
      mark += psMark(fi, x, y, r);
    } else if (b.label || (fi >= 0 && b.circle)) {
      const size = b.circle ? r * 1.05 : Math.min(r * 1.2, 9);
      mark += `<text x="${r1(x)}" y="${r1(y)}" style="font-size:${r1(size)}px">${b.label ?? face[fi]}</text>`;
    }
    s += group(i, shape + mark);
  }
  return s + `</svg>`;
}
