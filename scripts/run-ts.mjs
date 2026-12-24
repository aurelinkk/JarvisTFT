// Compile un script TypeScript en mémoire puis l'exécute.
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const dir = mkdtempSync(join(process.cwd(), "node_modules", ".run-"));
try {
  await build({ entryPoints: [process.argv[2]], bundle: true, platform: "node", format: "esm", packages: "external", banner: { js: "import { createRequire as __cr } from \"node:module\"; const require = __cr(import.meta.url);" }, outfile: join(dir, "s.mjs"), logLevel: "warning" });
  await import(pathToFileURL(join(dir, "s.mjs")).href);
} finally { rmSync(dir, { recursive: true, force: true }); }
