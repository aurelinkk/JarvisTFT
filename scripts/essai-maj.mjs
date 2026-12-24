/** Essai réel de la mise à jour, sous Windows : installe la version de `ancienne`, la laisse se remplacer par celle de `nouvelle`.
 *  node scripts/essai-maj.mjs ancienne nouvelle   : `nouvelle` est servie depuis cette machine
 *  node scripts/essai-maj.mjs ancienne github     : la nouvelle version est la dernière publiée sur GitHub, comme chez un joueur */
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";
const [oldDir, newDir] = process.argv.slice(2), PORT = 8123, CDP = 9333, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const online = newDir === "github", versionIn = (t) => /^version: (.+)$/m.exec(t)[1].trim(), versionOf = (d) => versionIn(readFileSync(join(d, "latest.yml"), "utf8"));
const from = versionOf(oldDir), to = online ? versionIn(await (await fetch("https://github.com/aurelinkk/JarvisTFT/releases/latest/download/latest.yml")).text()) : versionOf(newDir), t0 = Date.now();
const say = (m) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${m}`);
async function until(what, f, max = 120) { let last; for (let i = 0; i < max * 2; i++) { try { last = await f(); if (last) { say(`OK  ${what}`); return last; } } catch (e) { last = e.message; } await sleep(500); } throw new Error(`Échec : ${what} (${JSON.stringify(last)})`); }
const ps = (c) => execFileSync("powershell", ["-NoProfile", "-Command", c], { encoding: "utf8" }).trim();
const kill = () => { try { execFileSync("taskkill", ["/F", "/T", "/IM", "JarvisTFT.exe"], { stdio: "ignore" }); } catch { /* pas lancée */ } };
async function page(code) {
  const t = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).find((x) => x.type === "page"), ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error("connexion à l'appli refusée")); });
  const r = await new Promise((ok) => { ws.onmessage = (m) => ok(JSON.parse(m.data)); ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: code, awaitPromise: true, returnByValue: true } })); });
  ws.close(); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result?.result?.value;
}
const view = () => page("window.jarvis.view().then((v) => ({ app: v.app, lang: v.lang, scan: v.scan }))");

const asked = [];
const server = createServer((q, s) => { const f = join(newDir, basename(decodeURIComponent(q.url.split("?")[0]))); asked.push(q.url); if (!existsSync(f)) { s.writeHead(404).end(); return; } s.writeHead(200, { "content-length": statSync(f).size }); createReadStream(f).pipe(s); }).listen(PORT);
try {
  say(`Installation de la version ${from}`);
  execFileSync(join(oldDir, readdirSync(oldDir).find((f) => f.endsWith(".exe"))), ["/S"], { stdio: "ignore" });
  const programs = join(process.env.LOCALAPPDATA, "Programs"), exe = await until("appli installée", () => readdirSync(programs).map((d) => join(programs, d, "JarvisTFT.exe")).find((f) => existsSync(f)), 30);
  const feed = join(exe, "..", "resources", "app-update.yml"); console.log(readFileSync(feed, "utf8"));
  if (!online) writeFileSync(feed, `provider: generic\nurl: http://127.0.0.1:${PORT}\nupdaterCacheDirName: jarvis-tft-updater\n`);
  const data = join(process.env.APPDATA, "JarvisTFT"); mkdirSync(data, { recursive: true }); writeFileSync(join(data, "reglages.json"), JSON.stringify({ lang: "fr" }));
  const launch = () => spawn(exe, [`--remote-debugging-port=${CDP}`, "--remote-allow-origins=*"], { detached: true, stdio: "ignore" }).unref();
  launch();
  await until(`version ${from} lancée`, async () => (await view()).app.version === from, 60);
  await until(`version ${to} trouvée et téléchargée`, async () => { const { app } = await view(); if (app.state === "erreur" || app.state === "manuelle") throw new Error(app.message || app.state); return app.state === "prete" && app.next === to; }, 300);
  if (!(await page(`document.querySelector("header [data-act=appInstall]").innerText`)).includes(to)) throw new Error("Bouton d'installation absent");
  await page(`document.querySelector("header [data-act=appInstall]").click()`).catch(() => {});
  await until(`fichiers remplacés par la version ${to}`, () => existsSync(exe) && ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`).startsWith(to));
  await until("appli relancée toute seule", () => ps("@(Get-Process JarvisTFT -ErrorAction SilentlyContinue).Count") !== "0", 60);
  await sleep(3000); kill(); await sleep(2000); launch();
  const v = await until(`version ${to} en service`, async () => { const x = await view(); return x.app.version === to && x; }, 60);
  if (v.lang !== "fr") throw new Error("Réglages perdus pendant la mise à jour"); say("OK  réglages conservés");
  await page(`window.jarvis.send({ type: "scan", on: true })`);
  const s = await until("lecture d'écran en marche", async () => { const { scan } = await view(); return !/Démarrage|Arrêtée/.test(scan.status) && scan.status; }, 60);
  if (s.startsWith("Erreur")) throw new Error(s); say(`    état : ${s}`);
} catch (e) { console.error(e.message, "\nDemandes reçues :", asked); try { console.error(JSON.stringify(await view())); } catch { /* appli fermée */ } process.exitCode = 1; }
finally { kill(); server.close(); server.closeAllConnections(); }
