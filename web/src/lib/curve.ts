// How an input feels: a deadzone, then either an expo curve or a curve through
// points you place. And its graph, which can be dragged. A stick axis goes both
// ways from its resting position in the middle (both); a trigger only one.
// Plain code, so the mockup uses the same file.

export interface Curve {
  /** Percent. ex: 50 = squared. */
  dz: number;
  ex: number;
  /** The points are used, not the expo. */
  adv?: boolean;
  /** Percent of the travel past the deadzone, and of the output; in order, the last at 100. */
  pts?: [number, number][];
}
export const DEADZONE_MAX = 30;
export const POINTS_MAX = 8;
const GAP = 4;                         // percent of travel between points

/** A smooth curve through the points that never overshoots them (monotone cubic). */
function through(pts: [number, number][], u: number): number {
  const p: [number, number][] = [[0, 0], ...pts], n = p.length - 1;
  const slope = p.slice(1).map(([x, y], i) => (y - p[i][1]) / (x - p[i][0]));
  const m = p.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n) return slope[n - 1];
    const [a, b] = [slope[i - 1], slope[i]];
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  });
  let i = 0;
  while (i < n - 1 && u > p[i + 1][0]) i++;
  const w = p[i + 1][0] - p[i][0], t = (u - p[i][0]) / w, r = 1 - t;
  return p[i][1] * (1 + 2 * t) * r * r + m[i] * w * t * r * r + p[i + 1][1] * t * t * (3 - 2 * t) - m[i + 1] * w * t * t * r;
}

/** Deadzone d (0..1), then |out| = u^(1 + 2·expo) with u = (|v| − d) / (1 − d). */
export function shapeAxis(v: number, d: number, expo: number): number {
  const a = Math.min(1, Math.abs(v));
  if (a <= d) return 0;
  return Math.sign(v) * ((a - d) / (1 - d)) ** (1 + 2 * expo);
}
/** An input through its curve: the expo, or the points. */
export function shaped(v: number, c: Curve): number {
  if (!c.adv || !c.pts?.length) return shapeAxis(v, c.dz / 100, c.ex / 100);
  const u = shapeAxis(Math.abs(v), c.dz / 100, 0) * 100;  // its travel past the deadzone
  return u ? Math.sign(v) * Math.max(0, Math.min(1, through(c.pts, u) / 100)) : 0;
}

// ---- Points
const round = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));
/** To points: the ones it had, or ones that follow the expo curve. */
export const toPoints = (c: Curve): Curve =>
  ({ ...c, adv: true, pts: c.pts?.length ? c.pts : [25, 50, 75, 100].map((x) => [x, Math.round(100 * (x / 100) ** (1 + c.ex / 50))]) });
/** Moves point i, kept between its neighbours. The last one only goes up and down. */
export function setPoint(c: Curve, i: number, x: number, y: number): Curve {
  const pts = c.pts!.map((p) => [...p] as [number, number]), before = pts[i - 1] ?? [0, 0], after = pts[i + 1];
  pts[i] = [after ? round(x, before[0] + GAP, after[0] - GAP) : 100, round(y, before[1], after ? after[1] : 100)];
  return { ...c, pts };
}
/** Adds one on the curve: at x, or in the widest gap. Its number; null: no room. */
export function addPoint(c: Curve, x?: number): { curve: Curve; i: number } | null {
  const pts = c.pts!, xs = [0, ...pts.map((p) => p[0])];
  if (pts.length >= POINTS_MAX) return null;
  const gaps = xs.slice(1).map((b, i) => b - xs[i]);
  const i = x === undefined ? gaps.indexOf(Math.max(...gaps)) : Math.max(0, pts.findIndex((p) => p[0] > x));
  if (gaps[i] < 2 * GAP) return null;
  const at = round(x ?? (xs[i] + xs[i + 1]) / 2, xs[i] + GAP, xs[i + 1] - GAP);
  return { curve: { ...c, pts: [...pts.slice(0, i), [at, Math.round(through(pts, at))], ...pts.slice(i)] }, i };
}
/** Points from storage, checked; undefined if they're no use. */
export function cleanPoints(v: unknown): [number, number][] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > POINTS_MAX || v[v.length - 1]?.[0] !== 100) return undefined;
  let [x0, y0] = [0, 0];
  for (const p of v) {
    if (!Array.isArray(p) || !p.every(Number.isInteger) || p[0] <= x0 || p[1] < y0 || p[1] > 100) return undefined;
    [x0, y0] = p;
  }
  return v.map(([x, y]) => [x, y]);
}
export const removePoint = (c: Curve, i: number): Curve => ({ ...c, pts: c.pts!.filter((_, k) => k !== i) });

// ---- The graph: what goes in across, what is sent up; inside <svg viewBox="0 0 100 100">
// fixed: from 0 to 100% with no deadzone, so neither end moves (the speed curve).
const px = (x: number, both: boolean) => (both ? 50 + 43 * x : 7 + 86 * x);
const py = (y: number, both: boolean) => (both ? 50 - 43 * y : 93 - 86 * y);
const n1 = (v: number) => v.toFixed(1);
/** Where each handle is, 0 to 1: the deadzone, then the points, or half way along the expo curve. */
function handles(c: Curve): [number, number][] {
  const d = c.dz / 100, at = (u: number) => d + (1 - d) * u;
  return [[d, 0], ...(c.adv ? c.pts!.map(([x, y]) => [at(x / 100), y / 100] as [number, number]) : [[at(0.5), shaped(at(0.5), c)] as [number, number]])];
}
/** sel: the point chosen. */
export function graphSvg(c: Curve, both: boolean, sel = -1, fixed = false): string {
  const X = (v: number) => n1(px(v, both)), Y = (v: number) => n1(py(v, both)), d = c.dz / 100, lo = both ? -1 : 0;
  let line = "";
  for (let i = 0; i <= 100; i++) { const x = lo + (1 - lo) * i / 100; line += `${i ? "L" : "M"}${X(x)} ${Y(shaped(x, c))}`; }
  const grid = (both ? [-1, -0.5, 0.5, 1] : [0.25, 0.5, 0.75, 1]).map((v) => `M${X(v)} 7V93M7 ${Y(v)}H93`).join("");
  const dots = handles(c).flatMap(([x, y], i) => {
    if (fixed && i === 0) return [];
    const on = c.adv && i - 1 === sel ? " on" : "", one = (s: number, k: string) => `<circle class="hd${k}${on}" cx="${X(s * x)}" cy="${Y(s * y)}" r="3.4"/>`;
    return both && x > 0 ? [one(-1, " mir"), one(1, "")] : [one(1, "")];
  });
  return `<path class="grid" d="${grid}"/><rect class="dz" x="${X(both ? -d : 0)}" y="7" width="${n1(86 * d)}" height="86"/>`
    + `<path class="axes" d="M${X(0)} 7V93M7 ${Y(0)}H93"/><path class="gl" d="M${X(lo)} ${Y(lo)}L${X(1)} ${Y(1)}"/><path class="line" d="${line}"/>${dots.join("")}` + (fixed ? "" : `<circle class="now" r="2.6"/>`);
}
/** Moves the dot to where the input is. */
export function graphDot(svg: Element, c: Curve, both: boolean, v: number): void {
  const e = svg.querySelector(".now");
  e?.setAttribute("cx", n1(px(v, both)));
  e?.setAttribute("cy", n1(py(shaped(v, c), both)));
}

const NEAR = 8;                        // how close a press has to be, in the 100 × 100 view
const NEAR_MOUSE = 4;                  // to a handle, so a click between two points adds one
/** A press on the graph: takes the handle there, or adds a point on the curve.
 *  sel: the point taken (-1: the deadzone or the expo). move(): the curve as it's dragged. */
export function graphPress(svg: Element, c0: Curve, both: boolean, e: PointerEvent, fixed = false): { curve: Curve; sel: number; move: (e: PointerEvent) => Curve } | null {
  const raw = (p: PointerEvent) => {
    const r = svg.getBoundingClientRect(), x = (p.clientX - r.left) / r.width * 100, y = (p.clientY - r.top) / r.height * 100;
    return both ? [(x - 50) / 43, (50 - y) / 43] : [(x - 7) / 86, (93 - y) / 86];
  };
  const side = both && raw(e)[0] < 0 ? -1 : 1, unit = both ? 43 : 86;  // the other side is its mirror image
  const where = (p: PointerEvent) => raw(p).map((v) => v * side);
  const [x, y] = where(e);
  const far = handles(c0).map(([hx, hy]) => Math.hypot(x - hx, y - hy) * unit);
  if (fixed) far[0] = Infinity;
  let c = c0, k = far.indexOf(Math.min(...far));
  const travel = (v: number) => (v - c.dz / 100) / (1 - c.dz / 100) * 100;
  if (far[k] > (c.adv && e.pointerType !== "touch" ? NEAR_MOUSE : NEAR)) {
    if (!c.adv || Math.abs(y - shaped(x, c)) * unit > NEAR) return null;
    const added = addPoint(c, travel(x));
    if (!added) return null;
    c = added.curve;
    k = added.i + 1;
  }
  return {
    curve: c, sel: c.adv ? k - 1 : -1,
    move(p) {
      const [mx, my] = where(p);
      if (k === 0) return { ...c, dz: round(mx * 100, 0, DEADZONE_MAX) };
      if (c.adv && fixed && k === c.pts!.length) return c;
      if (c.adv) return setPoint(c, k - 1, travel(mx), my * 100);
      return { ...c, ex: round((Math.log(Math.max(0.125, Math.min(0.5, my))) / Math.log(0.5) - 1) * 50, 0, 100) };
    },
  };
}
