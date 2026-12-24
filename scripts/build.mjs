import { build } from "esbuild";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true }); mkdirSync("dist");
const node = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron", "electron-updater", "tesseract.js", "@tesseract.js-data/fra"], logLevel: "warning" };
await Promise.all([
  build({ ...node, entryPoints: ["src/main/main.ts"], outfile: "dist/main.js" }),
  build({ ...node, entryPoints: ["src/main/preload.ts"], outfile: "dist/preload.js" }),
  build({ entryPoints: ["src/ui/app.ts"], outfile: "dist/app.js", bundle: true, format: "iife", target: "chrome130", logLevel: "warning" }),
]);
for (const f of ["index.html", "style.css"]) copyFileSync(`src/ui/${f}`, `dist/${f}`);
