// Screenshots of the page as the target devices show it, using Edge or Chrome
// headless with phone emulation (a plain headless window can't be narrower
// than about 500 px, so it can't show a phone in portrait).
//
//   node web/tools/screens.mjs <url> <output folder> [device ...] [--init=<js>] [--name=<prefix>]
//
// Devices: pixel6 (412x915), pixel6-land (915x412), retroid (960x540), desktop
// (1280x800). Default: all. --init runs before the page's own scripts (e.g.
// set localStorage, or fake a gamepad); --name prefixes the file names;
// --scale sets the pixel ratio (default: the device's). Set
// BROWSER to the browser's path if it isn't found.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DEVICES, launch } from "./cdp.mjs";

const args = process.argv.slice(2);
const opts = Object.fromEntries(args.filter((a) => a.startsWith("--"))
  .map((a) => { const i = a.indexOf("="); return [a.slice(2, i < 0 ? undefined : i), i < 0 ? "" : a.slice(i + 1)]; }));
const [url, outDir, ...names] = args.filter((a) => !a.startsWith("--"));
if (!url || !outDir) {
  console.error("usage: node screens.mjs <url> <output folder> [device ...] [--init=<js>] [--name=<prefix>]");
  process.exit(2);
}

const { page, close } = await launch();
try {
  if (opts.init) await page.init(opts.init);
  mkdirSync(outDir, { recursive: true });
  for (const name of names.length ? names : Object.keys(DEVICES)) {
    await page.device(name, opts.scale ? Number(opts.scale) : undefined);
    await page.goto(url);
    const file = join(outDir, `${opts.name ? opts.name + "-" : ""}${name}.png`);
    await page.screenshot(file);
    console.log(`${name}: ${file}`);
  }
} finally {
  await close();
}
