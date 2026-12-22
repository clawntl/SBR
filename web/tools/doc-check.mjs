// Checks the docs' diagrams: text that touches other text, or a drawn line that runs through or close to text.
// Lines crossing lines aren't checked: look at the pictures too.
//
//   node web/tools/doc-check.mjs [file.svg ...]      (default: every docs/images/*.svg)

import { readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./cdp.mjs";

const dir = fileURLToPath(new URL("../../docs/images/", import.meta.url));
const files = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(dir).filter((f) => f.endsWith(".svg")).map((f) => dir + f);
// Text must keep this far (px) from other text and from lines: closer looks cramped.
const GAP = 3;
const { page, close } = await launch();
let problems = 0;
const probe = `(() => {
  const GAP = ${GAP}, out = [], svg = document.querySelector("svg");
  const texts = [...svg.querySelectorAll("text")].filter((t) => t.textContent.trim()).map((t) => {
    const r = t.getBoundingClientRect();
    // glyph box without most of the descent/ascent padding
    return { s: t.textContent, x0: r.left - GAP, x1: r.right + GAP, y0: r.top + r.height * 0.22 - GAP, y1: r.bottom - r.height * 0.2 + GAP };
  });
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j];
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) out.push("TEXT/TEXT  " + JSON.stringify(a.s) + " x " + JSON.stringify(b.s));
  }
  const shapes = [...svg.querySelectorAll("path,line,polyline,polygon,rect,circle,ellipse")].filter((e) => {
    if (e.closest("marker,defs,clipPath,mask")) return false;
    // A line drawn under filled shapes (a track behind circles) is hidden where text sits: marked data-under.
    if (e.hasAttribute("data-under")) return false;
    const cs = getComputedStyle(e);
    return cs.stroke && cs.stroke !== "none" && parseFloat(cs.strokeWidth) > 0 && cs.visibility !== "hidden";
  });
  for (const e of shapes) {
    let len; try { len = e.getTotalLength(); } catch { continue; }
    const m = e.getScreenCTM(), hits = new Set();
    const pt = svg.createSVGPoint();
    for (let d = 0; d <= len; d += 1) {
      const p = e.getPointAtLength(d); pt.x = p.x; pt.y = p.y; const q = pt.matrixTransform(m);
      texts.forEach((t, k) => { if (q.x > t.x0 && q.x < t.x1 && q.y > t.y0 && q.y < t.y1) hits.add(k); });
    }
    for (const k of hits) out.push("LINE/TEXT  " + JSON.stringify(texts[k].s) + "  <- " + e.tagName + " " + (e.getAttribute("d") || "").slice(0, 50));
  }
  return out;
})()`;
try { for (const f of files) {
  await page.call("Emulation.setDeviceMetricsOverride", { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.goto(pathToFileURL(f).href, 300); await sleep(100);
  const r = await page.eval(probe);
  problems += r.length;
  console.log((r.length ? "!! " : "ok ") + f.replace(/^.*[\\/]/, "")); for (const x of r) console.log("   " + x);
} } finally { await close(); }
process.exitCode = problems ? 1 : 0;
