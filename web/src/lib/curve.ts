// How an input feels: a deadzone, then an expo curve. And the picture of it in
// the Controller dialog, which can be dragged. Plain code, so the mockup uses
// the same file.

/** Percent. ex: 50 = squared. */
export interface Curve { dz: number; ex: number }
export const DEADZONE_MAX = 30;

/** Deadzone d (0..1), then |out| = u^(1 + 2·expo) with u = (|v| − d) / (1 − d). */
export function shapeAxis(v: number, d: number, expo: number): number {
  const a = Math.min(1, Math.abs(v));
  if (a <= d) return 0;
  return Math.sign(v) * ((a - d) / (1 - d)) ** (1 + 2 * expo);
}
export const shaped = (v: number, c: Curve): number => shapeAxis(v, c.dz / 100, c.ex / 100);

// ---- The picture. A stick (two curves: across, up) seen from above: its two
// deadzones as bands, and lines where a quarter, half and three quarters of
// the output are reached, so expo pushes them outwards. A trigger (one curve):
// pull across, output up. Two handles: the deadzone and where half is reached.
// Positions are -1..1 (0..1 for a trigger), up positive, in a 100 × 100 view.
const isStick = (c: Curve[]) => c.length === 2;
const at = (c: Curve[], x: number, y: number): [number, number] =>
  isStick(c) ? [50 + 43 * x, 50 - 43 * y] : [7 + 86 * x, 93 - 86 * y];
/** How far the input has to go for this much output. */
const inputFor = (out: number, c: Curve) => c.dz / 100 + (1 - c.dz / 100) * out ** (1 / (1 + c.ex / 50));
const n1 = (v: number) => v.toFixed(1);

type Handle = "dz" | "ex";
function handles(c: Curve[]): Record<Handle, [number, number]> {
  if (isStick(c)) return { dz: [c[0].dz / 100, c[1].dz / 100], ex: [inputFor(0.5, c[0]), inputFor(0.5, c[1])] };
  return { dz: [c[0].dz / 100, 0], ex: [inputFor(0.5, c[0]), 0.5] };
}

/** What's inside the <svg viewBox="0 0 100 100">. */
export function curveSvg(c: Curve[]): string {
  let s = "";
  if (isStick(c)) {
    const [x, y] = c, wx = 0.86 * x.dz, wy = 0.86 * y.dz;
    s += `<rect class="dz" x="${n1(50 - wx / 2)}" y="7" width="${n1(wx)}" height="86"/><rect class="dz" x="7" y="${n1(50 - wy / 2)}" width="86" height="${n1(wy)}"/>`;
    for (const out of [0.25, 0.5, 0.75]) {
      const dx = 43 * inputFor(out, x), dy = 43 * inputFor(out, y);
      s += `<path class="${out === 0.5 ? "half" : "gl"}" d="M${n1(50 - dx)} 7v86M${n1(50 + dx)} 7v86M7 ${n1(50 - dy)}h86M7 ${n1(50 + dy)}h86"/>`;
    }
    s += `<rect class="edge" x="7" y="7" width="86" height="86"/><circle class="edge" cx="50" cy="50" r="43"/>`;
  } else {
    let d = "M7 93";
    for (let i = 0; i <= 40; i++) {
      const u = c[0].dz / 100 + (1 - c[0].dz / 100) * i / 40, [px, py] = at(c, u, shaped(u, c[0]));
      d += `L${n1(px)} ${n1(py)}`;
    }
    s += `<rect class="dz" x="7" y="7" width="${n1(0.86 * c[0].dz)}" height="86"/><path class="gl" d="M7 93L93 7"/><path class="edge" d="M7 7V93H93"/><path class="line" d="${d}"/>`;
  }
  for (const [x, y] of Object.values(handles(c))) { const [px, py] = at(c, x, y); s += `<circle class="hd" cx="${n1(px)}" cy="${n1(py)}" r="3.6"/>`; }
  return s + `<path class="link"/><circle class="sent" r="3.4"/><circle class="now" r="2.6"/>`;
}

/** Moves the dots: where the input is (filled) and what it gives (ring). */
export function curveDots(svg: Element, c: Curve[], raw: number[]): void {
  const put = (sel: string, [x, y]: [number, number]) => { const e = svg.querySelector(sel); e?.setAttribute("cx", n1(x)); e?.setAttribute("cy", n1(y)); };
  const out = raw.map((v, i) => shaped(v, c[i]));
  const a = isStick(c) ? at(c, raw[0], raw[1]) : at(c, raw[0], out[0]);
  const b = isStick(c) ? at(c, out[0], out[1]) : a;
  put(".now", a);
  put(".sent", b);
  svg.querySelector(".link")?.setAttribute("d", `M${n1(a[0])} ${n1(a[1])}L${n1(b[0])} ${n1(b[1])}`);
}

const limit = (v: number, hi: number) => Math.round(Math.max(0, Math.min(hi, v)));
/** Starts a drag: call the result with each pointer position to get the new curves. */
export function curveDrag(svg: Element, c: Curve[], e: PointerEvent): (e: PointerEvent) => Curve[] {
  const where = (p: PointerEvent): [number, number] => {
    const r = svg.getBoundingClientRect(), x = (p.clientX - r.left) / r.width * 100, y = (p.clientY - r.top) / r.height * 100;
    return isStick(c) ? [Math.abs(x - 50) / 43, Math.abs(50 - y) / 43] : [(x - 7) / 86, (93 - y) / 86];
  };
  const h = handles(c), [x, y] = where(e);
  const far = (k: Handle) => Math.hypot(x - h[k][0], y - h[k][1]);
  const which: Handle = far("dz") < far("ex") ? "dz" : "ex";
  return (p) => {
    const w = where(p);
    return c.map((k, i) => {
      if (which === "dz") return { ...k, dz: limit(w[i] * 100, DEADZONE_MAX) };
      const u = Math.max(0.5, Math.min(0.8, (w[i] - k.dz / 100) / (1 - k.dz / 100)));
      return { ...k, ex: limit((Math.log(0.5) / Math.log(u) - 1) * 50, 100) };
    });
  };
}
