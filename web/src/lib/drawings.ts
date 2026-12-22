// Line drawings for the Drivers tab, the Tune tab's Record and IMU cards and the
// Info tab's How to, as SVG text for {@html}. Styled by the .dw classes in app.css, so they
// follow the theme. Sizes in the robot drawings are to scale where it
// matters (the ring and tyre: spec §7.1).

const wave = (x0: number, x1: number, y: number, a: number, step: number) => {
  let d = `M${x0} ${y}`;
  for (let x = x0, i = 0; x < x1; x += step, i++) d += ` q${step / 2} ${i % 2 ? a : -a} ${step} 0`;
  return d;
};
const arrowUp = (x: number, y0: number, y1: number, cls = "fx") => `<path class="${cls}" d="M${x} ${y0}V${y1}M${x - 4} ${y1 + 5}l4-5 4 5"/>`;

/** The robot from behind: the controller and the two driver boards on CAN. st: ok, warn or bad per board. */
export const rear = (st: string[] = ["ok", "ok"]) => `<svg class="dw" viewBox="0 0 220 150" aria-hidden="true">
  <line class="gnd" x1="14" y1="140" x2="206" y2="140"/>
  <rect class="wh" x="34" y="78" width="20" height="62" rx="8"/><rect class="wh" x="166" y="78" width="20" height="62" rx="8"/>
  <path class="ln" d="M54 109h12M154 109h12"/>
  <rect class="bd" x="66" y="12" width="88" height="116" rx="14"/>
  <rect class="pcb" x="92" y="24" width="36" height="22" rx="3"/><text x="110" y="38">ESP32</text>
  <path class="can" d="M110 46v24H84v26M110 70h26v26"/><text class="l ac" x="114" y="64">CAN</text>
  <rect class="pcb ${st[0]}" x="72" y="96" width="24" height="26" rx="3"/><text x="84" y="112">1</text>
  <rect class="pcb ${st[1]}" x="124" y="96" width="24" height="26" rx="3"/><text x="136" y="112">2</text>
  <text class="big" x="44" y="70">L</text><text class="big" x="176" y="70">R</text></svg>`;

/** Lifted on a box, wheels off the ground and free to turn. */
export const lifted = () => `<svg class="dw bigd" viewBox="0 0 240 126" aria-hidden="true">
  <line class="gnd" x1="16" y1="120" x2="224" y2="120"/>
  <rect class="stand" x="86" y="92" width="68" height="28" rx="3"/><text x="120" y="110">box</text>
  <rect class="wh" x="52" y="46" width="20" height="56" rx="8"/><rect class="wh" x="168" y="46" width="20" height="56" rx="8"/>
  <path class="ln" d="M72 74h10M158 74h10"/>
  <rect class="bd" x="82" y="8" width="76" height="84" rx="12"/>
  <path class="fx" d="M38 56v36M34 61l4-5 4 5M34 87l4 5 4-5"/><path class="fx" d="M202 56v36M198 61l4-5 4 5M198 87l4 5 4-5"/>
  <path class="ok2" d="M62 106v10M178 106v10" stroke-dasharray="2 3"/>
  <text class="okt" x="40" y="114">free</text><text class="okt" x="200" y="114">free</text></svg>`;

/** Resting on the ring's flat and the tyre at 25° (spec §7.1, to scale): it can't rock there. */
/** Resting on its ring for the IMU zero. prog: 0..1 of the 3 s, drawn as a ring round the clock (null: none);
 *  text under the clock; bad: the ring and text in red (it moved). */
export const rest = (o: { prog?: number | null; text?: string; bad?: boolean } = {}) => {
  const p = o.prog ?? null, col = o.bad ? ' style="stroke:var(--bad)"' : "";
  const k = 0.72, r = 29 * k, sn = Math.sin(25 * Math.PI / 180), cs = Math.cos(25 * Math.PI / 180);
  const ax = 104, ay = 134 - r, cy = -48 * k, ex = 70.2 * k, ey = 78 * k, y1 = (r - 300 * sn) / cs, R = 44;
  return `<svg class="dw bigd" viewBox="0 0 240 144" aria-hidden="true"><defs>
    <clipPath id="dwFlats"><path d="M-300 -300H300V${y1}L0 ${r / cs}L-300 ${y1}Z"/></clipPath>
    <clipPath id="dwEll"><ellipse cx="0" cy="${cy}" rx="${ex}" ry="${ey}"/></clipPath></defs>
    <line class="gnd" x1="16" y1="134" x2="224" y2="134"/>
    <path class="dash" d="M${ax} ${ay}V${ay - 100}"/>
    <path class="fx thin" d="M${ax} ${ay - R}A${R} ${R} 0 0 1 ${ax + R * sn} ${ay - R * cs}"/>
    <text class="ac r big" x="${ax - 5}" y="${ay - R + 2}">25°</text>
    <g transform="translate(${ax} ${ay}) rotate(25)">
      <g clip-path="url(#dwFlats)"><ellipse class="ring" cx="0" cy="${cy}" rx="${ex}" ry="${ey}"/></g>
      <path class="ring" clip-path="url(#dwEll)" d="M-300 ${y1}L0 ${r / cs}L300 ${y1}"/>
      <rect class="bd" x="${-9 * k}" y="${-112 * k}" width="${18 * k}" height="${112 * k}" rx="4"/>
      <path class="dash" d="M0 0V${-132 * k}"/>
      <circle class="wh" cx="0" cy="0" r="${r}"/><circle class="ln" cx="0" cy="0" r="2.5"/>
    </g>
    <circle class="mu" cx="200" cy="38" r="15"/><path class="fx" d="M200 29v9l6 4"/>
    ${p !== null ? `<circle class="fx zarc" cx="200" cy="38" r="20" pathLength="100" stroke-dasharray="${(Math.min(1, p) * 100).toFixed(1)} 100" transform="rotate(-90 200 38)"${col}/>` : ""}
    <text class="ac big" x="200" y="${p !== null ? 72 : 68}"${o.bad ? ' style="fill:var(--bad)"' : ""}>${o.text ?? "3 s still"}</text></svg>`;
};

/** Seen from above: sides, node numbers and which way each wheel turns for forwards. */
export const top = (nodes: [number, number] = [1, 2]) => `<svg class="dw bigd" viewBox="0 0 240 130" aria-hidden="true">
  <rect class="bd" x="96" y="32" width="48" height="62" rx="10"/>
  <rect class="wh" x="72" y="36" width="18" height="54" rx="7"/><rect class="wh" x="150" y="36" width="18" height="54" rx="7"/>
  <path class="ln" d="M90 63h6M144 63h6"/>
  ${arrowUp(120, 26, 8)}<text class="l ac" x="128" y="16">front</text>
  ${arrowUp(60, 80, 48, "ok2")}${arrowUp(180, 80, 48, "ok2")}
  <text class="big" x="81" y="110">Left</text><text x="81" y="122">node ${nodes[0]}</text>
  <text class="big" x="159" y="110">Right</text><text x="159" y="122">node ${nodes[1]}</text></svg>`;

/** The battery: its cells and voltage, or a bench supply. type: the boards' number (0 LiPo, 1 LiHV, 2 Li-Ion, 3 DC supply). */
export const batt = (type: number, cells: number) => {
  if (type === 3 || type > 3 || cells < 1) return `<svg class="dw bigd" viewBox="0 0 240 80" aria-hidden="true">
    <rect class="bd" x="70" y="16" width="100" height="40" rx="6"/><text class="big" x="120" y="40">${type === 3 ? "bench supply" : "not set"}</text>
    <path class="ln" d="M170 36h30"/><text x="120" y="72">${type === 3 ? "no battery checks" : "choose the battery"}</text></svg>`;
  const name = ["LiPo", "LiHV", "Li-Ion"][type], V = [3.7, 3.8, 3.6][type], w = (140 - (cells - 1) * 6) / cells;
  let s = "";
  for (let i = 0; i < cells; i++) {
    const x = 56 + i * (w + 6);
    s += `<rect class="cell" x="${x}" y="22" width="${w}" height="30" rx="3"/><text x="${x + w / 2}" y="41">${V} V</text>`;
  }
  return `<svg class="dw bigd" viewBox="0 0 240 80" aria-hidden="true"><rect class="bd" x="48" y="14" width="156" height="46" rx="8"/>
    <rect class="pcb" x="204" y="28" width="8" height="18" rx="2"/>${s}<text class="big" x="126" y="74">${cells}S ${name} · ${(V * cells).toFixed(1)} V</text></svg>`;
};

const num = (v: number | null | undefined, n: number) => (v === null || v === undefined ? "-" : (+v.toFixed(n)).toString());
/** The motor as the board sees it: resistance and inductance, pole pairs and Kv. */
export const motor = (pp: number | null, kv: number | null, r: number | null, lMh: number | null) => `<svg class="dw bigd" viewBox="0 0 240 84" aria-hidden="true">
  <text class="big" x="120" y="16">${num(pp, 0)} pole pairs · ${num(kv, 0)} Kv</text>
  <path class="ln" d="M16 46h28l5-10 10 20 10-20 10 20 10-20 5 10h14"/>
  <path class="fx" d="M108 46h8a8 8 0 0 1 16 0a8 8 0 0 1 16 0a8 8 0 0 1 16 0a8 8 0 0 1 16 0h44"/>
  <text x="70" y="74">R ${num(r, 2)} Ω</text><text x="156" y="74">L ${num(lMh, 2)} mH</text></svg>`;

/** The current loop: what is asked (dashed) and the current that follows. */
export const loop = (tfMs: number | null) => `<svg class="dw bigd" viewBox="0 0 240 84" aria-hidden="true">
  <path class="gnd" d="M20 70h204"/>
  <path class="dash" d="M20 70h44V22h160"/><path class="fx" d="M20 70h44C74 70 76 20 92 20S116 23 224 22"/>
  <text class="l" x="150" y="16">asked</text><text class="l ac" x="150" y="36">current</text><text class="l" x="70" y="82">${num(tfMs, 2)} ms filter</text></svg>`;

/** Anti-cogging: the bumps without the table, smooth with it. */
export const cog = () => `<svg class="dw bigd" viewBox="0 0 240 80" aria-hidden="true">
  <path class="mu" d="${wave(20, 220, 26, 9, 12.5)}"/><path class="fx" d="M20 58h200"/>
  <text class="l" x="20" y="12">without: bumps</text><text class="l ac" x="20" y="74">with the table: smooth</text></svg>`;

/** Recording that starts when it balances: lying, stood up, then the recording. */
export const recBal = (s: number) => `<svg class="dw" viewBox="0 0 200 64" aria-hidden="true"><line class="gnd" x1="6" y1="52" x2="194" y2="52"/>
  <rect class="bd" x="14" y="43" width="28" height="7" rx="3"/><circle class="wh" cx="16" cy="45" r="6"/>
  <path class="ln" d="M48 40h14M58 36l4 4-4 4"/>
  <rect class="bd" x="72" y="12" width="8" height="30" rx="3"/><circle class="wh" cx="76" cy="44" r="7"/>
  <path class="dash" d="M90 6v52"/><rect class="recbar" x="90" y="22" width="100" height="14" rx="3"/><text x="140" y="32">${s} s</text></svg>`;
/** Recording that starts at once. */
export const recNow = (s: number) => `<svg class="dw" viewBox="0 0 200 64" aria-hidden="true"><line class="gnd" x1="6" y1="52" x2="194" y2="52"/>
  <path class="dash" d="M14 6v52"/><text class="l" x="18" y="14">press</text>
  <rect class="recbar" x="14" y="22" width="100" height="14" rx="3"/><text x="64" y="32">${s} s</text>
  <rect class="bd" x="150" y="12" width="8" height="30" rx="3"/><circle class="wh" cx="154" cy="44" r="7"/></svg>`;

/** The robot's axes, seen from its right side: X forwards, Y along the axle (into the page), Z up (spec §5.3). */
export const axes = () => `<svg class="dw" viewBox="0 0 92 80" aria-hidden="true">
  <line class="gnd" x1="40" y1="74" x2="88" y2="74"/>
  <rect class="bd" x="58" y="8" width="14" height="48" rx="5"/><circle class="wh" cx="65" cy="60" r="13"/>
  <rect class="pcb" x="60" y="22" width="10" height="8" rx="1.5"/>
  <path class="fx" d="M14 62h24M33 57l5 5-5 5"/><text class="ac big" x="44" y="58">X</text>
  <path class="fx" d="M14 62V36M9 41l5-5 5 5"/><text class="ac big" x="14" y="30">Z</text>
  <circle class="fx thin" cx="14" cy="62" r="5"/><path class="fx thin" d="M10.5 58.5l7 7M17.5 58.5l-7 7"/>
  <text class="ac big" x="5" y="78">Y</text></svg>`;

// Small drawings for the Set-up list
export const thIdentify = () => `<svg class="dw th" viewBox="0 0 64 44" aria-hidden="true"><circle class="wh" cx="22" cy="23" r="13"/><circle class="ln" cx="22" cy="23" r="3"/>
  <path class="fx" d="M10 9a17 17 0 0 1 26 2M36 11l-5 0M36 11l0-5"/><text class="ac" x="49" y="34" style="font-size:15px">Ω</text></svg>`;
export const thAlign = () => `<svg class="dw th" viewBox="0 0 64 44" aria-hidden="true"><rect class="mag-n" x="12" y="7" width="20" height="11" rx="2"/><rect class="mag-s" x="32" y="7" width="20" height="11" rx="2"/>
  <text x="22" y="15.5">N</text><text x="42" y="15.5">S</text><path class="fx" d="M32 21v6M29 24l3 3 3-3"/><rect class="pcb" x="20" y="30" width="24" height="8" rx="2"/></svg>`;
export const thCog = () => `<svg class="dw th" viewBox="0 0 64 44" aria-hidden="true"><path class="mu" d="${wave(8, 56, 15, 6, 6)}"/><path class="fx" d="M8 31h48"/></svg>`;
export const thTest = () => `<svg class="dw th" viewBox="0 0 64 44" aria-hidden="true"><line class="gnd" x1="4" y1="41" x2="60" y2="41"/><rect class="stand" x="25" y="31" width="14" height="10"/>
  <rect class="wh" x="12" y="11" width="8" height="23" rx="3.5"/><rect class="wh" x="44" y="11" width="8" height="23" rx="3.5"/><rect class="bd" x="20" y="3" width="24" height="28" rx="5"/>
  <path class="fx" d="M6 14v16M3.5 17.5 6 14l2.5 3.5"/><path class="fx" d="M58 14v16M55.5 17.5 58 14l2.5 3.5"/></svg>`;
export const thWiring = () => `<svg class="dw th" viewBox="0 0 64 44" aria-hidden="true"><rect class="bd" x="23" y="8" width="18" height="24" rx="4"/>
  <rect class="wh" x="13" y="10" width="7" height="20" rx="3"/><rect class="wh" x="44" y="10" width="7" height="20" rx="3"/>
  <path class="fx" d="M16 36q16 9 32 0M44 34l4 2-2.5 4"/><text x="16" y="7">1</text><text x="48" y="7">2</text></svg>`;

// ---- Info, How to: 240 wide. The robot from the side: wheel and body.
const RD = Math.PI / 180;
const n1 = (v: number) => +v.toFixed(1);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const howSvg = (h: number, inner: string) => `<svg class="dw bigd" viewBox="0 0 240 ${h}" aria-hidden="true">${inner}</svg>`;
const robS = (x: number, gy: number, a = 0) => {
  const cy = gy - 10;
  return `<g transform="rotate(${a} ${x} ${cy})"><rect class="bd" x="${x - 6}" y="${cy - 54}" width="12" height="52" rx="5"/></g><circle class="wh" cx="${x}" cy="${cy}" r="10"/>`;
};
const pt = (cx: number, cy: number, r: number, a: number) => `${n1(cx + r * Math.sin(a * RD))} ${n1(cy - r * Math.cos(a * RD))}`;
const wedge = (cx: number, cy: number, r: number, a1: number, a2: number) =>
  `<path class="zone" d="M${cx} ${cy}L${pt(cx, cy, r, a1)}A${r} ${r} 0 0 1 ${pt(cx, cy, r, a2)}Z"/>`;
const angle = (cx: number, cy: number, r: number, a: number) =>
  `<text class="ac" x="${n1(cx + r * Math.sin(a * RD))}" y="${n1(cy - r * Math.cos(a * RD) + 4)}">${Math.abs(a)}°</text>`;
const buttons = (pts: number[][], r: number) =>
  pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--bg)" stroke="var(--accent)" stroke-width="1.6"/>`).join("");

/** Start: both drivers at RUN, Resume, then hold it upright (inside the start window). */
export const howStart = () => howSvg(110, `<text class="ac big" x="40" y="14">1</text><text class="ac big" x="123" y="14">2</text><text class="ac big" x="206" y="14">3</text>
  <rect class="pcb ok" x="14" y="28" width="52" height="20" rx="10"/><circle cx="25" cy="38" r="3" fill="var(--ok)"/><text class="okt" x="45" y="41.5">RUN</text>
  <rect class="pcb ok" x="14" y="54" width="52" height="20" rx="10"/><circle cx="25" cy="64" r="3" fill="var(--ok)"/><text class="okt" x="45" y="67.5">RUN</text>
  <path class="ln" d="M74 51h14M84 47l4 4-4 4"/>
  <rect x="94" y="40" width="58" height="22" rx="11" fill="var(--accent)"/><text x="123" y="54.5" style="fill:var(--on-accent)">Resume</text>
  <path class="ln" d="M158 51h14M168 47l4 4-4 4"/>
  <line class="gnd" x1="178" y1="100" x2="234" y2="100"/>${wedge(206, 90, 54, -5, 5)}${robS(206, 100)}`);

/** Stop: Pause, a gamepad's face buttons, or BOOT. */
export const howStop = () => howSvg(96, `<rect x="10" y="34" width="60" height="24" rx="12" fill="var(--bad)"/><text x="40" y="49.5" style="fill:var(--on-bad)">Pause</text><text x="40" y="80">Top right</text>
  <text x="86" y="50">or</text>${buttons([[122, 34], [122, 58], [110, 46], [134, 46]], 6)}<text x="122" y="80">A, B, X or Y</text>
  <text x="158" y="50">or</text>
  <rect class="pcb" x="176" y="24" width="54" height="44" rx="4"/><rect x="184" y="48" width="16" height="12" rx="2.5" fill="var(--surface-2)" stroke="var(--accent)" stroke-width="1.8"/>
  <circle cx="218" cy="36" r="3.5" fill="var(--muted)"/><text x="203" y="80">BOOT</text>`);

/** Where the motors stop: 25° forwards or back, 30° sideways. */
export const howFall = () => howSvg(110, `<text x="60" y="12">From the side</text><text x="182" y="12">From behind</text>
  <line class="gnd" x1="10" y1="100" x2="110" y2="100"/>${wedge(60, 90, 60, -25, 25)}${robS(60, 100)}${angle(60, 90, 70, -25)}${angle(60, 90, 70, 25)}
  <line class="gnd" x1="132" y1="100" x2="232" y2="100"/>${wedge(182, 86, 56, -30, 30)}
  <rect class="bd" x="170" y="36" width="24" height="46" rx="6"/><rect class="wh" x="156" y="70" width="10" height="30" rx="4"/><rect class="wh" x="198" y="70" width="10" height="30" rx="4"/>
  ${angle(182, 86, 66, -30)}${angle(182, 86, 66, 30)}`);

/** The stick's directions; let go and it stops. */
export const howDrive = () => howSvg(110, `<circle cx="66" cy="57" r="40" fill="var(--pad-2)" stroke="var(--line-2)"/><circle cx="66" cy="57" r="12" fill="var(--accent)"/>
  <path class="fx" d="M66 40V24M61 29l5-5 5 5M66 74v16M61 85l5 5 5-5M49 57H33M38 52l-5 5 5 5M83 57h16M94 52l5 5-5 5"/>
  <text x="66" y="12">Forwards</text><text x="66" y="107">Back</text><text class="r" x="22" y="60">Turn</text><text class="l" x="110" y="60">Turn</text>
  <line class="gnd" x1="150" y1="96" x2="232" y2="96"/>${robS(191, 96)}<path class="ok2" d="M179 102h24"/><text x="191" y="14">Let go: it stops</text>`);

/** A gamepad: what drives, resumes and pauses. */
export const howPad = () => howSvg(110, `<path class="bd" d="M72 36h96c18 0 27 14 31 34s-5 34-18 34c-10 0-14-10-24-16H83c-10 6-14 16-24 16-13 0-22-14-18-34s13-34 31-34z"/>
  <circle class="wh" cx="88" cy="62" r="11"/><circle class="wh" cx="146" cy="82" r="9"/>${buttons([[170, 50], [170, 72], [159, 61], [181, 61]], 5)}
  <rect x="122" y="52" width="14" height="7" rx="3.5" fill="var(--accent)"/>
  <path class="ln" d="M64 22l18 30M136 22l-6 28M196 22l-18 30"/><text x="60" y="16">Drive</text><text x="138" y="16">Start: resume</text><text x="200" y="16">Pause</text>`);

/** Leaning at the balance angle, creeping forwards. */
export const howCreep = () => howSvg(110, `<line class="gnd" x1="20" y1="96" x2="220" y2="96"/><path class="dash" d="M100 14V86"/>${robS(100, 96, 10)}
  <path class="fx" d="M100 20A66 66 0 0 1 ${pt(100, 86, 66, 10)}"/><text class="ac l" x="${n1(100 + 66 * Math.sin(10 * RD)) + 8}" y="24">Balance angle</text>
  <path class="fx" d="M130 104h44M169 100l5 4-5 4"/><text class="l" x="180" y="107">Creeps</text>`);

/** A driver's light blinking orange, and a low battery. */
export const howNoStart = () => howSvg(100, `<rect class="pcb" x="20" y="22" width="84" height="50" rx="5"/><circle class="hblink" cx="44" cy="38" r="5" fill="#ffa000"/><circle class="hblink" cx="62" cy="38" r="5" fill="#ffa000"/>
  <text x="62" y="90">Motor driver</text>
  <rect class="bd" x="140" y="30" width="72" height="32" rx="5"/><rect class="pcb" x="212" y="39" width="6" height="14" rx="2"/><rect x="146" y="36" width="10" height="20" rx="2" fill="var(--bad)"/>
  <text x="179" y="90">Low battery</text>`);

/** Phone, robot and router: its own network (name) and the one it joins. */
export const howJoin = (name: string) => howSvg(110, `<rect class="bd" x="14" y="30" width="30" height="54" rx="5"/><rect class="pcb" x="18" y="36" width="22" height="40" rx="2"/><text x="29" y="100">Phone</text>
  <path class="can" d="M48 56H96"/><text class="ac" x="72" y="50">${esc(name)}</text><text x="72" y="70">192.168.4.1</text>
  <rect class="bd" x="108" y="30" width="24" height="44" rx="6"/><rect class="wh" x="98" y="56" width="8" height="28" rx="3"/><rect class="wh" x="134" y="56" width="8" height="28" rx="3"/><text x="120" y="100">Robot</text>
  <path class="can" d="M146 66H186"/><text class="ac" x="166" y="60">Your network</text>
  <rect class="bd" x="190" y="58" width="40" height="18" rx="4"/><path class="ln" d="M198 58V42M222 58V42"/><circle cx="200" cy="67" r="1.8" fill="var(--ok)"/><circle cx="207" cy="67" r="1.8" fill="var(--ok)"/>
  <text x="210" y="100">Router</text>`);

/** The controller board: BOOT held 5 s, the light flashing blue. */
export const howBoot = () => howSvg(104, `<rect class="pcb" x="60" y="14" width="120" height="74" rx="6"/><rect class="bd" x="104" y="26" width="34" height="24" rx="2"/><text x="121" y="41">ESP32</text>
  <rect x="76" y="62" width="18" height="14" rx="3" fill="var(--surface-2)" stroke="var(--accent)" stroke-width="1.8"/><text class="ac" x="85" y="100">BOOT</text>
  <path class="fx" d="M85 34v20M81 50l4 4 4-4"/><text class="ac big l" x="30" y="40">5 s</text>
  <circle class="hblink" cx="160" cy="68" r="6" fill="#3050ff"/><text x="160" y="100">Flashes blue</text>`);

/** Firmware: the file over Wi-Fi to the robot, then over CAN to the drivers. */
export const howUpdate = () => howSvg(110, `<path class="bd" d="M14 30h24l8 8v38H14z"/><path class="ln" d="M38 30v8h8"/><text x="30" y="92">.bin</text>
  <path class="can" d="M52 54H86"/><text class="ac" x="69" y="48">Wi-Fi</text>
  <rect class="pcb" x="90" y="38" width="46" height="32" rx="3"/><text x="113" y="57">ESP32</text><text x="113" y="92">Robot</text>
  <path class="can" d="M136 54H158M158 54V36h22M158 54v18h22"/><text class="ac" x="147" y="48">CAN</text>
  <rect class="pcb" x="180" y="26" width="26" height="20" rx="3"/><text x="193" y="39.5">1</text><rect class="pcb" x="180" y="62" width="26" height="20" rx="3"/><text x="193" y="75.5">2</text>
  <text x="193" y="100">Drivers</text>`);

/** A tilt trace for "it wobbles": f(t) is the line's height (up is positive) at t from 0 to 1. */
export const trace = (f: (t: number) => number) => `<svg class="dw" viewBox="0 0 84 26" aria-hidden="true"><path class="dash" d="M2 13h80"/><path class="fx" style="stroke-width:1.6" d="M${
  Array.from({ length: 81 }, (_, i) => `${n1(2 + i)} ${n1(Math.max(2, Math.min(24, 13 - f(i / 80))))}`).join("L")}"/></svg>`;
