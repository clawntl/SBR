// The robot drawn in its present pose: 3D, or three flat views (side, back, top) of the same model.
// Plain WebGL2, no library. Sizes in mm, body axes as in spec §5.3: x forwards, y left, z up, from the axle.
// The rings, wheels and axle height are to the spec (§7.1). The body between them is a PLACEHOLDER until
// the CAD is finished: replace placeholderBody() with the real mesh.

type V3 = [number, number, number];
type V2 = [number, number];
type Mat = ArrayLike<number>;

export interface Pose {
  /** deg: forwards, right side down, to the left */
  tilt: number; lean: number; hdg: number;
  /** wheel angles against the body, rad */
  wl: number; wr: number;
  /** where it is, mm, and how far it has gone along its heading */
  x: number; y: number; run: number;
  /** what the arrows show: m/s and deg/s */
  v: number; yaw: number;
  /** colour of the light on top: "ok", "warn", "bad" or "" */
  level: string;
}
export type ViewMode = "2d" | "3d";

const RAD = Math.PI / 180;
const R_W = 29, TRACK = 90, W_W = 18, DC = 48, A = 70.2, B = 78, R_CUT = 33, FLAT = 25 * RAD;
const RING_Y0 = 58, RING_Y1 = 65, BAND = 9;                     // placeholder: ring thickness and width
const PART = { body: 0, ring: 1, tyre: 2, hub: 3, front: 4, led: 5, frame: 6 };

// ---- Mesh: [x y z nx ny nz part]
const mesh = () => {
  const v: number[] = [], tri = (a: V3, b: V3, c: V3, p: number, na: V3, nb = na, nc = na) => { for (const [q, n] of [[a, na], [b, nb], [c, nc]] as [V3, V3][]) v.push(...q, ...n, p); };
  const quad = (a: V3, b: V3, c: V3, d: V3, p: number, n: V3) => { tri(a, b, c, p, n); tri(a, c, d, p, n); };
  return { v, tri, quad,
    box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, p: number) {
      quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], p, [1, 0, 0]); quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], p, [-1, 0, 0]);
      quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], p, [0, 1, 0]); quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], p, [0, -1, 0]);
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], p, [0, 0, 1]); quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], p, [0, 0, -1]);
    },
    /** A cylinder along y. */
    cyl(x: number, z: number, r: number, y0: number, y1: number, p: number, pEnd = p, n = 40) {
      const at = (i: number) => { const a = i / n * 2 * Math.PI; return [Math.cos(a), Math.sin(a)]; };
      for (let i = 0; i < n; i++) {
        const [c0, s0] = at(i), [c1, s1] = at(i + 1), P = (c: number, s: number, y: number): V3 => [x + r * c, y, z + r * s];
        const n0: V3 = [c0, 0, s0], n1: V3 = [c1, 0, s1];
        tri(P(c0, s0, y0), P(c1, s1, y0), P(c1, s1, y1), p, n0, n1, n1); tri(P(c0, s0, y0), P(c1, s1, y1), P(c0, s0, y1), p, n0, n1, n0);
        tri([x, y1, z], P(c0, s0, y1), P(c1, s1, y1), pEnd, [0, 1, 0]); tri([x, y0, z], P(c1, s1, y0), P(c0, s0, y0), pEnd, [0, -1, 0]);
      }
    },
  };
};

/** The ring seen from the side: pairs of outer and inner points from one end of the gap to the other. */
const ringShape = (() => {
  const pts: [V2, V2][] = [], n = 160, sn = Math.sin(FLAT), cs = Math.cos(FLAT);
  for (let i = 0; i <= n; i++) {
    const a = i / n * 2 * Math.PI, dx = Math.sin(a), dz = -Math.cos(a);   // from straight down, round
    let r = 1 / Math.hypot(dx / A, dz / B);
    for (const s of [1, -1]) { const d = s * sn * dx - cs * dz; if (d > 0) r = Math.min(r, (R_W + DC * cs) / d); }  // the flats
    const out: V2 = [r * dx, DC + r * dz]; if (Math.hypot(...out) < R_CUT) continue;
    let q = r - BAND; while (q < r && Math.hypot(q * dx, DC + q * dz) < R_CUT) q += .25;
    pts.push([out, [q * dx, DC + q * dz]]);
  }
  return pts;
})();

type Mesh = ReturnType<typeof mesh>;

function rings(m: Mesh) {
  for (const [y0, y1] of [[RING_Y0, RING_Y1], [-RING_Y1, -RING_Y0]]) {
    const P = (q: V2, y: number): V3 => [q[0], y, q[1]], nrm = (a: V2, b: V2, s: number): V3 => { const x = b[0] - a[0], z = b[1] - a[1], l = Math.hypot(x, z) || 1; return [s * z / l, 0, -s * x / l]; };
    for (let i = 0; i + 1 < ringShape.length; i++) {
      const [o0, i0] = ringShape[i], [o1, i1] = ringShape[i + 1], no = nrm(o0, o1, 1), ni = nrm(i0, i1, -1);
      m.quad(P(o0, y0), P(o1, y0), P(o1, y1), P(o0, y1), PART.ring, no); m.quad(P(i0, y0), P(i1, y0), P(i1, y1), P(i0, y1), PART.ring, ni);
      m.quad(P(o0, y1), P(o1, y1), P(i1, y1), P(i0, y1), PART.ring, [0, 1, 0]); m.quad(P(o0, y0), P(o1, y0), P(i1, y0), P(i0, y0), PART.ring, [0, -1, 0]);
    }
  }
}
function placeholderBody(m: Mesh) {
  m.box(-15, 15, -31, 31, -12, 104, PART.body);
  m.box(15, 16.5, -23, 23, 40, 96, PART.front);                                  // the front, in the accent colour
  m.box(-7, 7, -7, 7, 104, 107, PART.led);                                       // the status light
  for (const s of [1, -1]) {
    const a = s > 0 ? RING_Y0 + 1 : -RING_Y0 - 6, b = a + 5;
    m.box(-64, 64, a, b, 70, 78, PART.frame); m.box(-4, 4, a, b, 70, 120, PART.frame);  // what carries each ring
    for (const z of [74, 98]) m.cyl(0, z, 4, Math.min(s * 31, s * 60), Math.max(s * 31, s * 60), PART.frame, PART.frame, 16);
  }
  m.cyl(0, 0, 5, -TRACK / 2, TRACK / 2, PART.frame, PART.frame, 16);
}
function wheel(m: Mesh, y: number) {
  m.cyl(0, 0, R_W, y - W_W / 2, y + W_W / 2, PART.tyre);
  for (const s of [1, -1]) {
    const a = y + s * W_W / 2, b = a + s * 1, lo = Math.min(a, b), hi = Math.max(a, b);
    m.cyl(0, 0, 8, lo - .3, hi + .3, PART.hub, PART.hub, 24);
    for (let k = 0; k < 5; k++) {                                                // spokes, so the turning shows
      const t = k / 5 * 2 * Math.PI, c = Math.cos(t), q = Math.sin(t), f = (u: number, w: number): V3 => [u * c - w * q, s > 0 ? hi : lo, u * q + w * c];
      m.quad(f(4, -2.6), f(22, -2.6), f(22, 2.6), f(4, 2.6), PART.hub, [0, s, 0]);
    }
  }
}

// ---- Where it touches the ground: the lowest of the rings' and tyres' edges, whatever the pose
const EDGE: V3[] = [];
for (const y of [RING_Y0, RING_Y1, -RING_Y0, -RING_Y1]) for (const [o] of ringShape) EDGE.push([o[0], y, o[1]]);
for (const c of [TRACK / 2, -TRACK / 2]) for (const s of [1, -1]) for (let i = 0; i < 72; i++) EDGE.push([R_W * Math.cos(i * 5 * RAD), c + s * W_W / 2, R_W * Math.sin(i * 5 * RAD)]);

// ---- Matrices, 4 x 4, columns first
const mul = (a: Mat, b: Mat) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const rotY = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
const rotX = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
const move = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const look = (eye: V3, at: V3, up: V3) => { const f = unit(sub(eye, at)), r = unit(cross(up, f)), u = cross(f, r); return [r[0], u[0], f[0], 0, r[1], u[1], f[1], 0, r[2], u[2], f[2], 0, -dot(r, eye), -dot(u, eye), -dot(f, eye), 1]; };
const persp = (fov: number, asp: number, n: number, f: number) => { const t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; };
const ortho = (h: number, asp: number, n: number, f: number) => [2 / (h * asp), 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, 2 / (n - f), 0, 0, 0, (f + n) / (n - f), 1];

const VS = `#version 300 es
  in vec3 p; in vec3 n; in float k; uniform mat4 vp, m; uniform vec3 pal[7]; out vec3 N; out vec3 C; out vec3 W; flat out int K;
  void main() { vec4 w = m * vec4(p, 1.); W = w.xyz; N = mat3(m) * n; K = int(k + .5); C = pal[K]; gl_Position = vp * w; }`;
const FS = `#version 300 es
  precision highp float; in vec3 N; in vec3 C; in vec3 W; flat in int K; uniform vec3 eye, sun; out vec4 o;
  void main() { vec3 n = normalize(N), v = normalize(eye - W); if (dot(n, v) < 0.) n = -n;
    float l = .42 + .5 * max(dot(n, sun), 0.) + .14 * max(n.z, 0.); float s = pow(max(dot(n, normalize(sun + v)), 0.), 24.) * .12;
    vec3 c = K == 5 ? C : C * l + s; o = vec4(c, 1.); }`;
const GVS = `#version 300 es
  in vec3 p; uniform mat4 vp; out vec3 W; void main() { W = p; gl_Position = vp * vec4(p, 1.); }`;
const GFS = `#version 300 es
  precision highp float; in vec3 W; uniform vec4 at; uniform int kind; uniform vec3 line, flat_; uniform float reach; out vec4 o;
  float grid(float v) { float w = fwidth(v); return 1. - smoothstep(0., 1.4, abs(fract(v - .5) - .5) / w); }
  void main() {
    if (kind == 2) { o = vec4(flat_, 1.); return; }                                      // an arrow
    if (kind == 1) { float a = W.z > -1.6 ? 1. : .75 * grid((W.x + W.y + at.w + W.z * .9) / 12.) ;  // the ground from the side
      a *= 1. - smoothstep(.75, 1., length(W.xy) / reach); o = vec4(line, 1.) * a; return; }
    float r = length(W.xy); vec2 q = vec2(at.z * W.x - at.y * W.y, at.y * W.x + at.z * W.y) ;
    q.x += at.x; q.y += at.w; q /= 60.;
    float g = max(grid(q.x), grid(q.y)) * (1. - smoothstep(.35, 1., r / reach)) * .9;
    float s = .30 * exp(-(W.x * W.x / 2600. + W.y * W.y / 5200.));
    o = vec4(line * g, g) * (1. - s) + vec4(0., 0., 0., s); }`;

const hex = (s: string): V3 => { s = s.trim().replace("#", ""); if (s.length === 3) s = [...s].map((c) => c + c).join(""); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as V3; };
const mix = (a: V3, b: V3, t: number) => a.map((v, i) => v + (b[i] - v) * t) as V3;

export interface RobotView {
  draw: (p: Pose) => void;
  view: { mode: ViewMode; az: number; el: number };
  /** Gives the graphics memory back (a phone's browser keeps only a few of these). */
  free: () => void;
}

/** Null: this browser can't draw it. */
export function createRobotView(canvas: HTMLCanvasElement): RobotView | null {
  const got = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!got) return null;
  const gl: WebGL2RenderingContext = got;
  const prog = (vs: string, fs: string) => { const p = gl.createProgram()!; for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as [number, string][]) { const h = gl.createShader(t)!; gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h) ?? "shader"); gl.attachShader(p, h); }
    gl.linkProgram(p); const u: Record<string, WebGLUniformLocation | null> = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i)!.name.replace("[0]", ""); u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
  const solid = prog(VS, FS), ground = prog(GVS, GFS);
  const m = mesh(), range: V2[] = [], part = (f: () => void) => { const a = m.v.length / 7; f(); range.push([a, m.v.length / 7 - a]); };
  part(() => { rings(m); placeholderBody(m); }); part(() => wheel(m, TRACK / 2)); part(() => wheel(m, -TRACK / 2));
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
  for (const [n, c, at] of [["p", 3, 0], ["n", 3, 12], ["k", 1, 24]] as [string, number, number][]) { const l = gl.getAttribLocation(solid.p, n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, c, gl.FLOAT, false, 28, at); }
  const gvao = gl.createVertexArray(), gbuf = gl.createBuffer(); gl.bindVertexArray(gvao); gl.bindBuffer(gl.ARRAY_BUFFER, gbuf); { const l = gl.getAttribLocation(ground.p, "p"); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 0, 0); }

  const HOME = { az: 146, el: 22 }, view = { mode: "2d" as ViewMode, ...HOME };
  let pal: ReturnType<typeof colours>, palFor = "";
  const colours = () => { const st = getComputedStyle(document.documentElement), c = (n: string) => hex(st.getPropertyValue(n)), light = c("--bg")[0] > .5;
    const text = c("--text"), muted = c("--muted"), surf = c("--surface"), acc = c("--accent");
    return { light, line: mix(c("--line-2"), muted, .25), acc, ok: c("--ok"), warn: c("--warn"), bad: c("--bad"), muted,
      body: light ? mix(surf, muted, .30) : mix(surf, text, .52), ring: light ? mix(surf, text, .55) : mix(surf, text, .80),
      tyre: light ? mix(text, surf, .22) : mix(surf, text, .20), hub: light ? mix(surf, muted, .25) : mix(surf, text, .75), frame: light ? mix(surf, muted, .75) : mix(surf, text, .38) }; };

  const poly = (tris: number[]) => { gl.bindBuffer(gl.ARRAY_BUFFER, gbuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tris), gl.DYNAMIC_DRAW); gl.drawArrays(gl.TRIANGLES, 0, tris.length / 3); };
  /** A flat arrow along a line of points [x, y], drawn in the plane put() gives. */
  const arrow = (pts: V2[], w: number, put: (u: number, v: number) => V3) => { const t: number[] = [], n = pts.length, dir = (i: number): V2 => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const e = (i: number, s: number) => { const d = dir(i); return put(pts[i][0] - d[1] * s, pts[i][1] + d[0] * s); };
    for (let i = 0; i + 1 < n; i++) t.push(...e(i, w), ...e(i, -w), ...e(i + 1, -w), ...e(i, w), ...e(i + 1, -w), ...e(i + 1, w));
    const d = dir(n - 1), q = pts[n - 1]; t.push(...e(n - 1, w * 2.6), ...e(n - 1, -w * 2.6), ...put(q[0] + d[0] * w * 4, q[1] + d[1] * w * 4)); return t; };

  function scene(vpMat: Float32Array, eye: V3, flat: string, P: Pose, body: Float32Array, reach: number, room = 0) {
    const set = (pr: typeof solid) => { gl.useProgram(pr.p); gl.uniformMatrix4fv(pr.u.vp, false, vpMat); };
    set(ground); gl.bindVertexArray(gvao); gl.disable(gl.DEPTH_TEST);
    gl.uniform3fv(ground.u.line, pal.line); gl.uniform3fv(ground.u.flat_, pal.acc); gl.uniform1f(ground.u.reach, reach);
    const z = reach;
    if (flat === "side") { gl.uniform1i(ground.u.kind, 1); gl.uniform4f(ground.u.at, 0, 0, 1, P.run % 12); poly([-z, 0, -9, z, 0, -9, z, 0, 0, -z, 0, -9, z, 0, 0, -z, 0, 0]); }
    else if (flat === "back") { gl.uniform1i(ground.u.kind, 1); gl.uniform4f(ground.u.at, 0, 0, 1, 0); poly([0, -z, -9, 0, z, -9, 0, z, 0, 0, -z, -9, 0, z, 0, 0, -z, 0]); }
    else { gl.uniform1i(ground.u.kind, 0); const h = P.hdg * RAD; gl.uniform4f(ground.u.at, P.x % 6000, Math.sin(h), Math.cos(h), P.y % 6000); poly([-z, -z, 0, z, -z, 0, z, z, 0, -z, -z, 0, z, z, 0, -z, z, 0]); }
    // Where it's going: the path at this speed and turn, or round on the spot
    gl.uniform1i(ground.u.kind, 2);
    const sp = Math.abs(P.v), s = Math.sign(P.v), w = P.yaw * RAD;
    if (sp > .04) {
      const near = !flat && s < 0, from = flat ? 70 : near ? 30 : 84, far = Math.min(flat ? room - from - 20 : near ? 55 : 150, 30 + sp * 220), pts: V2[] = []; let x = s * from, y = 0, a = 0;
      for (let i = 0; i <= 16; i++) { pts.push([x, y]); const ds = far / 16; x += s * ds * Math.cos(a); y += s * ds * Math.sin(a); a += w * ds / (Math.max(sp, .1) * 1000); }
      if (flat === "side") { const l = 14 + Math.min(1, sp / .6) * 40; poly(arrow([[-s * l, -22], [s * (l - 10), -22]], 2.6, (u, v) => [u, 0, v])); }
      else if (flat !== "back") poly(arrow(pts, 5, (u, v) => [u, v, 1]));
    } else if (Math.abs(P.yaw) > 8 && flat !== "side" && flat !== "back") {
      const t = Math.sign(P.yaw), span = Math.min(80, 25 + Math.abs(P.yaw) * .5) * RAD;
      for (const b of [0, Math.PI]) { const pts: V2[] = [], r = flat ? 104 : 96; for (let i = 0; i <= 14; i++) { const a = b + t * (i / 14 - .5) * span; pts.push([r * Math.cos(a), r * Math.sin(a)]); } poly(arrow(pts, 4, (u, v) => [u, v, 1])); }
    }
    set(solid); gl.bindVertexArray(vao); gl.enable(gl.DEPTH_TEST);
    const led = P.level === "ok" ? pal.ok : P.level === "warn" ? pal.warn : P.level === "bad" ? pal.bad : pal.muted;
    gl.uniform3fv(solid.u.pal, [pal.body, pal.ring, pal.tyre, pal.hub, pal.acc, led, pal.frame].flat());
    gl.uniform3fv(solid.u.eye, eye); gl.uniform3fv(solid.u.sun, unit([eye[0] * .5 - eye[1] * .35, eye[1] * .5 + eye[0] * .35, Math.abs(eye[2]) * .4 + Math.hypot(...eye) * .55]));
    [body, mul(body, rotY(P.wl)), mul(body, rotY(P.wr))].forEach((mm, i) => { gl.uniformMatrix4fv(solid.u.m, false, mm); gl.drawArrays(gl.TRIANGLES, range[i][0], range[i][1]); });
  }

  function draw(P: Pose) {
    const dpr = Math.min(devicePixelRatio || 1, 2.5), W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const r = document.documentElement.dataset, key = `${r.theme} ${r.accent}`;
    if (key !== palFor) { pal = colours(); palFor = key; }
    const R = mul(rotY(P.tilt * RAD), rotX(P.lean * RAD));
    let low = 1e9; for (const e of EDGE) low = Math.min(low, R[2] * e[0] + R[6] * e[1] + R[10] * e[2]);
    // Follow the middle of the rings, so a lying robot stays in view
    const body = mul(move(-R[8] * DC, -R[9] * DC, -low), R);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (view.mode === "3d") {
      // A tall card keeps its top line free; a low and narrow one has its text on the left, so the robot moves over
      const low2 = canvas.clientHeight < 230, top = low2 ? 0 : Math.round(34 * dpr), side = low2 && canvas.clientWidth < 460 ? Math.round(16 * dpr) : 0, VH = H - top;
      gl.viewport(0, 0, W, VH);
      const fov = 26 * RAD, asp = W / VH, d = 112 / Math.tan(fov / 2) * Math.max(1, 1.05 / asp), a = view.az * RAD, e = view.el * RAD, at: V3 = [0, 0, 66];
      const eye: V3 = [d * Math.cos(e) * Math.cos(a), d * Math.cos(e) * Math.sin(a), at[2] + d * Math.sin(e)];
      const lens = persp(fov, asp, 60, 3000); lens[8] = -2 * side / W;
      scene(mul(lens, look(eye, at, [0, 0, 1])), eye, "", P, body, 420);
      return;
    }
    gl.enable(gl.SCISSOR_TEST);
    const w = Math.floor(W / 3), h = P.hdg * RAD;
    const flats: [string, V3, V3, V3][] = [["side", [0, -900, 66], [0, 0, 1], [0, 0, 66]], ["back", [-900, 0, 66], [0, 0, 1], [0, 0, 66]], ["top", [0, 0, 900], [Math.cos(h), -Math.sin(h), 0], [0, 0, 0]]];
      flats.forEach(([k, eye, up, at], i) => {
      gl.viewport(i * w, 0, w, H); gl.scissor(i * w, 0, w, H);
      const asp = w / H, tall = k === "top" ? 264 / Math.min(1, asp) : Math.max(200, 166 / asp);
      scene(mul(ortho(tall, asp, 1, 2000), look(eye, at, up)), eye, k, P, body, k === "top" ? 160 : Math.min(130, tall * asp * .5), 128);
    });
  }

  // Drag to look round, double tap to go back
  let held: [number, number, number, number] | null = null;
  canvas.addEventListener("pointerdown", (e) => { if (view.mode !== "3d") return; held = [e.clientX, e.clientY, view.az, view.el]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => { if (!held) return; view.az = held[2] - (e.clientX - held[0]) * .6; view.el = Math.max(2, Math.min(88, held[3] + (e.clientY - held[1]) * .5)); });
  for (const t of ["pointerup", "pointercancel"] as const) canvas.addEventListener(t, () => (held = null));
  canvas.addEventListener("dblclick", () => Object.assign(view, HOME));
  return { draw, view, free: () => gl.getExtension("WEBGL_lose_context")?.loseContext() };
}
