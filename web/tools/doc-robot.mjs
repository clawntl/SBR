// The robot drawings in the docs (docs/images/robot-*.svg), from its geometry:
// the same numbers and ring outline as the page's robot card
// (src/lib/robotview.ts) and the firmware (firmware/include/Config.h).
//
//   node web/tools/doc-robot.mjs

import { writeFileSync } from "node:fs";

const RAD = Math.PI / 180;
const R_W = 29, DC = 48, A = 70.2, B = 78, R_CUT = 33, FLAT = 25 * RAD, BAND = 9, IMU = 56.5;
const out = (name, svg) => writeFileSync(new URL(`../../docs/images/${name}`, import.meta.url), svg);

// The ring seen from the side, as in robotview.ts: outer and inner edge, from one end of the gap round to the other.
const ring = [];
{
  const n = 240, sn = Math.sin(FLAT), cs = Math.cos(FLAT);
  for (let i = 0; i <= n; i++) {
    const a = i / n * 2 * Math.PI, dx = Math.sin(a), dz = -Math.cos(a);
    let r = 1 / Math.hypot(dx / A, dz / B);
    for (const s of [1, -1]) { const d = s * sn * dx - cs * dz; if (d > 0) r = Math.min(r, (R_W + DC * cs) / d); }
    const o = [r * dx, DC + r * dz]; if (Math.hypot(...o) < R_CUT) continue;
    let q = r - BAND; while (q < r && Math.hypot(q * dx, DC + q * dz) < R_CUT) q += 0.25;
    ring.push([o, [q * dx, DC + q * dz]]);
  }
}
const BODY = [[-15, -12], [15, -12], [15, 104], [-15, 104]];

const FONT = `font-family="Segoe UI, system-ui, -apple-system, Helvetica, Arial, sans-serif"`;
const C = { text: "#1f2328", muted: "#57606a", line: "#d0d7de", ring: "#8c959f", body: "#6e7781", tyre: "#424a53", blue: "#0969da", green: "#1a7f37", orange: "#bc4c00", purple: "#8250df", floor: "#afb8c1" };
const f1 = (v) => (Math.round(v * 10) / 10).toString();

/** One pose: theta in degrees (top forward is positive). Returns SVG with the axle at (cx, floor - height) and the robot standing on the floor. */
function pose(theta, cx, floorY, k, opts = {}) {
  const t = theta * RAD, c = Math.cos(t), s = Math.sin(t);
  const rot = ([x, z]) => [x * c + z * s, -x * s + z * c];
  const pts = [...ring.map(([o]) => rot(o))];
  for (let i = 0; i < 72; i++) pts.push(rot([R_W * Math.cos(i * 5 * RAD), R_W * Math.sin(i * 5 * RAD)]));
  const low = Math.min(...pts.map((p) => p[1]));
  const X = (p) => f1(cx + p[0] * k), Y = (p) => f1(floorY - (p[1] - low) * k);
  const P = (p) => { const q = rot(p); return `${X(q)} ${Y(q)}`; };
  const ringPath = "M" + ring.map(([o]) => P(o)).join("L") + "L" + [...ring].reverse().map(([, i]) => P(i)).join("L") + "Z";
  const body = "M" + BODY.map(P).join("L") + "Z";
  const axle = rot([0, 0]), rc = rot([0, DC]), imu = rot([0, IMU]);
  let g = `<path d="${body}" fill="${C.body}" opacity=".35"/>`;
  g += `<circle cx="${X(axle)}" cy="${Y(axle)}" r="${f1(R_W * k)}" fill="${C.tyre}" opacity=".9"/>`;
  g += `<circle cx="${X(axle)}" cy="${Y(axle)}" r="${f1(8 * k)}" fill="#8c959f"/>`;
  g += `<path d="${ringPath}" fill="${C.ring}" stroke="#6e7781" stroke-width="1"/>`;
  if (opts.marks !== false) {
    g += `<circle cx="${X(imu)}" cy="${Y(imu)}" r="${f1(Math.max(3.5, 3 * k))}" fill="${C.green}"/>`;
    g += `<g stroke="${C.purple}" stroke-width="2"><path d="M${f1(+X(rc) - 6)} ${Y(rc)}h12M${X(rc)} ${f1(+Y(rc) - 6)}v12"/></g>`;
    g += `<circle cx="${X(axle)}" cy="${Y(axle)}" r="3" fill="#fff"/>`;
  }
  return { g, X, Y, rot, low, at: (p) => [+X(rot(p)), +Y(rot(p))] };
}

// ---- Side view with dimensions
{
  const k = 2.2, W = 900, H = 560, cx = 290, floor = 470;
  const r = pose(0, cx, floor, k);
  const [ax, ay] = r.at([0, 0]), [rx, ry] = r.at([0, DC]), [ix, iy] = r.at([0, IMU]);
  const top = r.at([0, DC + B])[1], bot = r.at([0, DC - B])[1], left = r.at([-A, DC])[0], right = r.at([A, DC])[0];
  const dim = (x1, y1, x2, y2, label, lx, ly, anchor = "middle", col = C.muted) =>
    `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${col}" stroke-width="1.2" marker-start="url(#a)" marker-end="url(#a)"/><text x="${lx}" y="${ly}" fill="${col}" font-size="15" text-anchor="${anchor}">${label}</text>`;
  const callout = (x, y, tx, ty, label, col) => `<path d="M${x} ${y}L${tx} ${ty}" stroke="${col}" stroke-width="1.2"/><text x="${tx + 8}" y="${ty + 5}" fill="${col}" font-size="15" font-weight="600">${label}</text>`;
  const flat = r.at([R_W * Math.sin(FLAT) + 18 * Math.cos(FLAT), -R_W * Math.cos(FLAT) + 18 * Math.sin(FLAT)]);  // on the flat, past the cut
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" ${FONT}>
<defs><marker id="a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" fill="${C.muted}"/></marker></defs>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="14" fill="#ffffff" stroke="${C.line}"/>
<text x="28" y="42" font-size="21" font-weight="700" fill="${C.text}">The robot from the side</text>
<text x="28" y="66" font-size="14" fill="${C.muted}">Front to the right. Sizes in mm, from the CAD (firmware/include/Config.h).</text>
<path d="M60 ${floor}H${right + 30}" stroke="${C.floor}" stroke-width="2"/>
${r.g}
${dim(left, top - 22, right, top - 22, "Ring 140.4 wide", (left + right) / 2, top - 30)}
${dim(left - 26, top, left - 26, bot, "", 0, 0)}<text x="${left - 34}" y="${(top + bot) / 2}" fill="${C.muted}" font-size="15" text-anchor="end">156 tall</text>
<path d="M${ax + 75} ${ay}H${right + 82}M${rx + 75} ${ry}H${right + 34}M${ix + 75} ${iy}H${right + 82}" stroke="${C.line}" stroke-width="1" stroke-dasharray="3 3"/>
${dim(right + 28, ay, right + 28, ry, "48", right + 36, (ay + ry) / 2 + 5, "start", C.purple)}
${dim(right + 76, ay, right + 76, iy, "56.5", right + 84, (ay + iy) / 2 + 5, "start", C.green)}
${callout(ix + 4, iy - 4, 590, 150, "IMU, on the controller board", C.green)}
${callout(rx + 6, ry + 2, 590, 190, "Ring centre, near the centre of mass", C.purple)}
${callout(ax + 3, ay + 3, 590, ay + 30, "Axle; wheels ⌀58", C.text)}
${callout(flat[0], flat[1], 590, ay + 62, "Flat each side, at 25° tilt", C.orange)}
<text x="598" y="${ay + 85}" font-size="14" fill="${C.muted}">Wheels touch the floor below 25°.</text>
<text x="${cx}" y="${floor + 34}" font-size="13.5" fill="${C.muted}" text-anchor="middle">Grey block: the body, drawn simply until the new CAD is done.</text>
</svg>`;
  out("robot-geometry.svg", s);
}

// ---- The poses
{
  const k = 1.05, W = 920, H = 330, floor = 250;
  const P = [
    [0, "Upright", "Wheel mode: balances", "on its wheels", C.blue],
    [25, "25° tilt", "Rests on the flat", "and the tyre", C.orange],
    [90, "Lying on its front", "Ring mode: rolls on its", "rings (Stage 9)", C.purple],
    [180, "Upside down", "Ring mode: holds it", "on its rings (Stage 9)", C.purple],
  ];
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" ${FONT}>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="14" fill="#ffffff" stroke="${C.line}"/>
<text x="24" y="38" font-size="20" font-weight="700" fill="${C.text}">How it sits at different tilts</text>`;
  P.forEach(([th, title, l1, l2, col], i) => {
    const cx = 120 + i * 225, r = pose(th, cx, floor, k);
    s += `<path d="M${cx - 95} ${floor}H${cx + 95}" stroke="${C.floor}" stroke-width="2"/>${r.g}`;
    s += `<text x="${cx}" y="${floor + 28}" font-size="16" font-weight="700" fill="${col}" text-anchor="middle">${title}</text>`;
    s += `<text x="${cx}" y="${floor + 48}" font-size="13.5" fill="${C.muted}" text-anchor="middle">${l1}</text><text x="${cx}" y="${floor + 66}" font-size="13.5" fill="${C.muted}" text-anchor="middle">${l2}</text>`;
  });
  s += `</svg>`;
  out("robot-poses.svg", s);
}
console.log("done");
