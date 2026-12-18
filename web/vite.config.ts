// Builds the page into dist/index.html: one file with the scripts and styles
// inlined, which the firmware serves gzipped (firmware/scripts/embed_web.py).
//
// The dev and preview servers (python web/build.py --dev / --preview) talk to
// a simulated robot (sim/robot.mjs), or with SBR_ROBOT=<address> pass /ws and
// the other robot routes through to the real one.
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteSingleFile } from "vite-plugin-singlefile";
import { simRobot, devicePreview } from "./sim/robot.mjs";
import { padDrawings } from "./pads-plugin.mjs";

declare const process: { env: Record<string, string | undefined> };

const robot = process.env.SBR_ROBOT;
// build.py runs the servers in a copy on this PC, so it says where the repo is.
const repo = process.env.SBR_REPO ??
  decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const host = process.env.SBR_LAN ? true : "localhost";

const proxy = robot
  ? Object.fromEntries([
      ["/ws", { target: `ws://${robot}`, ws: true }],
      ...["/capture.csv", "/old", "/firmware", "/driver-firmware"].map((p) => [p, `http://${robot}`]),
    ])
  : undefined;

export default defineConfig(({ command }) => ({
  plugins: [
    svelte(), viteSingleFile(), padDrawings(),
    ...(command === "serve" ? [devicePreview()] : []),
    ...(command === "serve" && !robot ? [simRobot(repo)] : []),
  ],
  build: {
    reportCompressedSize: true,
  },
  server: { host, port: 5173, strictPort: true, proxy },
  preview: { host, port: 4173, strictPort: true, proxy },
}));
