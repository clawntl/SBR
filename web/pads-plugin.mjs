// @ts-nocheck  (Node code for Vite; the page's type check doesn't cover it)
// The controller drawings (vendor/opencontroller/pads.json) at /pads.json, as
// the robot serves them (embedded by firmware/scripts/embed_web.py), and their
// hash for the page, so a browser keeps them until they change.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const FILE = new URL("./vendor/opencontroller/pads.json", import.meta.url);

export function padDrawings() {
  const attach = (server) => {
    server.middlewares.use((req, res, next) => {
      if (req.url.split("?")[0] !== "/pads.json") return next();
      res.setHeader("Content-Type", "application/json");
      res.end(readFileSync(FILE));
    });
  };
  const version = createHash("sha256").update(readFileSync(FILE)).digest("hex").slice(0, 10);
  return {
    name: "pad-drawings",
    config: () => ({ define: { __PADS_VERSION__: JSON.stringify(version) } }),
    configureServer: attach,
    configurePreviewServer: attach,
  };
}
