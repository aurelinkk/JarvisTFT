import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, net, screen, session as electronSession, type NativeImage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Check, Command, Shot, View } from "../core/bridge";
import { checkMeta, fetchMeta, localize } from "../core/meta";
import type { GameLog } from "../core/report";
import { autoZones, parseSlot, parseTrait, titleBar, zoneList, type Pixels, type Zone, type Zones } from "../core/scan";
import { Session } from "../core/session";
import type { Frame } from "../core/tracker";
import type { Lang, Meta } from "../core/types";
import { Updates } from "./maj";
import { Ocr } from "./ocr";

interface Settings { zonesManuelles: Zones | null; lang: Lang; displayId: string | null; overlay: { x: number; y: number; width: number; height: number } | null }
const DAY = 20 * 3600 * 1000, SCAN_MS = 300;
if (process.env.JARVIS_DONNEES) app.setPath("userData", process.env.JARVIS_DONNEES);
if (!app.requestSingleInstanceLock()) app.quit();

const file = (n: string) => join(app.getPath("userData"), n);
function load<T>(n: string, d: T): T { try { return JSON.parse(readFileSync(file(n), "utf8")) as T; } catch { return d; } }
/** Écrit à côté puis renomme : une coupure ne laisse jamais un fichier à moitié écrit. */
function save(n: string, x: unknown) { mkdirSync(app.getPath("userData"), { recursive: true }); writeFileSync(file(n + ".tmp"), JSON.stringify(x)); renameSync(file(n + ".tmp"), file(n)); }

let main: BrowserWindow | null = null, overlay: BrowserWindow | null = null, game: Session, settings: Settings, updates: Updates;
let scanOk = false, found: string | null = null, shots = new Map<string, NativeImage>();
let scanOn = false, scanStatus = "Arrêtée", dataStatus = "", overlayVisible = false, overlayLocked = false, ocr: Ocr | null = null;

function loadMeta(): Meta {
  const bundled = JSON.parse(readFileSync(join(app.getAppPath(), "data", "meta.json"), "utf8")) as Meta;
  const local = existsSync(file("meta.json")) ? load<Meta | null>("meta.json", null) : null;
  return local && local.format === 2 && checkMeta(local).length === 0 && local.fetchedAt > bundled.fetchedAt ? local : bundled;
}
const view = (): View => ({
  ...game.view(), scan: { on: scanOn, status: scanStatus, ok: scanOk, manual: !!settings.zonesManuelles }, lang: settings.lang, app: updates.view,
  data: { set: game.meta.set, updatedAt: game.meta.updatedAt, fetchedAt: game.meta.fetchedAt, comps: game.meta.comps.length, status: dataStatus },
  overlay: { visible: overlayVisible, locked: overlayLocked },
});
const windows = () => [main, overlay].filter((w): w is BrowserWindow => !!w && !w.isDestroyed());
const push = () => { const v = view(); for (const w of windows()) w.webContents.send("view", v); };

async function refresh() {
  if (dataStatus.startsWith("Mise à jour")) return;
  dataStatus = "Mise à jour en cours…"; push();
  try {
    const get = async (u: string) => { const r = await net.fetch(u, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`MetaTFT répond ${r.status}`); return r.json(); };
    const m = await fetchMeta(get, Date.now(), (d, t) => { if (d % 10 === 0) { dataStatus = `Mise à jour en cours… ${d}/${t}`; push(); } });
    save("meta.json", m); game.setMeta(localize(m, settings.lang)); dataStatus = "";
    for (const w of windows()) w.webContents.send("meta");
  } catch (e) { dataStatus = `Mise à jour impossible (${(e as Error).message}). Les données du ${new Date(game.meta.fetchedAt).toLocaleDateString("fr-FR")} restent utilisées.`; }
  push();
}

const cropOf = (img: NativeImage) => { const { width: W, height: H } = img.getSize(1); return (z: Zone): Pixels => {
  const x = Math.max(0, Math.min(W - 4, Math.round(z.x * W))), y = Math.max(0, Math.min(H - 4, Math.round(z.y * H)));
  const c = img.crop({ x, y, width: Math.max(4, Math.min(W - x, Math.round(z.w * W))), height: Math.max(4, Math.min(H - y, Math.round(z.h * H))) }), s = c.getSize(1);
  return { data: c.toBitmap(), width: s.width, height: s.height };
}; };
async function grab(displayId: string | null) {
  const displays = screen.getAllDisplays(), d = displays.find((x) => String(x.id) === displayId) ?? screen.getPrimaryDisplay();
  const thumbnailSize = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const src = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
  return { src, one: src.find((s) => s.display_id === String(d.id)) ?? src[0] };
}
const zonesFor = (img: NativeImage): Zones => {
  const { width, height } = img.getSize(1), strip = img.crop({ x: 0, y: 0, width, height: Math.min(80, height) });
  return autoZones(width, height, titleBar({ data: strip.toBitmap(), width, height: strip.getSize(1).height }));
};
/** Nombre de choses reconnues : sert à trouver l'écran du jeu. */
const scoreOf = (f: Frame) => (f.round ? 2 : 0) + (f.level ? 1 : 0) + (f.gold !== null ? 1 : 0) + (f.shop?.filter((s) => s && s !== "?").length ?? 0) + Object.keys(f.traits ?? {}).length;
async function check(displayId: string, z: Zones): Promise<Check> {
  const img = shots.get(displayId); if (!img) throw new Error("reprends une capture");
  ocr ??= await Ocr.create();
  const raw: Record<string, string> = {}, f = await ocr.read(cropOf(img), z, game.meta, raw), { width: W, height: H } = img.getSize(1), m = game.meta;
  const png = (r: Zone) => img.crop({ x: Math.round(r.x * W), y: Math.round(r.y * H), width: Math.max(4, Math.round(r.w * W)), height: Math.max(4, Math.round(r.h * H)) }).toDataURL();
  const value: Record<string, string> = { round: f.round ?? "?", level: String(f.level ?? "?"), gold: String(f.gold ?? "?") };
  z.shop.forEach((_, i) => { value[`shop${i}`] = raw[`shop${i}`] ? m.units[parseSlot(raw[`shop${i}`]!, m)]?.name ?? "?" : "vide"; });
  const rows = zoneList(z).map((x) => ({ key: x.key, label: x.label, image: png(x.zone), raw: raw[x.key] ?? "", value: value[x.key]! }));
  z.traits.forEach((t, i) => { const r = raw[`trait${i}`]; if (!r) return; const id = parseTrait(r, m); rows.push({ key: `trait${i}`, label: `Trait ${i + 1}`, image: png({ ...t.name, x: t.count.x, w: t.name.x + t.name.w - t.count.x }), raw: `${raw[`nb${i}`] ?? ""} ${r}`.trim(), value: id ? `${raw[`nb${i}`] ?? "?"} ${m.traits[id]!.name}` : "?" }); });
  return { score: scoreOf(f), rows };
}
let blind = 0;
async function scanLoop() {
  while (scanOn) {
    const t0 = Date.now();
    try {
      ocr ??= await Ocr.create();
      const { src, one } = await grab(settings.zonesManuelles ? settings.displayId : found);
      if (!one || one.thumbnail.isEmpty()) throw new Error("capture d'écran impossible");
      let f: Frame;
      if (settings.zonesManuelles) f = await ocr.read(cropOf(one.thumbnail), settings.zonesManuelles, game.meta);
      else if (found) f = await ocr.read(cropOf(one.thumbnail), zonesFor(one.thumbnail), game.meta);
      else {
        // Plusieurs écrans : on garde celui où l'on reconnaît une partie.
        const all = [];
        for (const s of src) if (!s.thumbnail.isEmpty()) all.push({ s, f: await ocr.read(cropOf(s.thumbnail), zonesFor(s.thumbnail), game.meta) });
        const best = all.sort((a, b) => scoreOf(b.f) - scoreOf(a.f))[0]!;
        f = best.f; if (scoreOf(f) >= 3) found = best.s.display_id;
      }
      if (!scanOn) break;
      blind = scoreOf(f) >= 2 ? 0 : blind + 1; if (blind > 25) { found = null; blind = 0; }
      scanOk = scoreOf(f) >= 2;
      const status = f.shop ? "Boutique lue" : scanOk ? "Partie lue, boutique fermée" : "TFT non reconnu à l'écran";
      const changed = game.frame(f);
      if (changed || status !== scanStatus) { scanStatus = status; push(); }
    } catch (e) { scanStatus = `Erreur de lecture : ${(e as Error).message}`; push(); await new Promise((r) => setTimeout(r, 3000)); }
    await new Promise((r) => setTimeout(r, Math.max(60, SCAN_MS - (Date.now() - t0))));
  }
}
function setScan(on: boolean) { if (on === scanOn) return; scanOn = on; scanOk = false; found = null; scanStatus = on ? "Démarrage…" : "Arrêtée"; push(); if (on) void scanLoop(); else updates.resume(); }

const web = { preload: join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true };
function openOverlay() {
  if (overlay && !overlay.isDestroyed()) { overlay.showInactive(); }
  else {
    const area = screen.getPrimaryDisplay().workArea;
    overlay = new BrowserWindow({ width: 330, height: 620, x: area.x + area.width - 350, y: area.y + 90, ...settings.overlay, frame: false, transparent: true, resizable: true, minWidth: 260, minHeight: 200, skipTaskbar: true, focusable: false, show: false, hasShadow: false, webPreferences: web });
    overlay.setAlwaysOnTop(true, "screen-saver"); overlay.setVisibleOnAllWorkspaces(true);
    void overlay.loadFile(join(__dirname, "index.html"), { query: { overlay: "1" } });
    overlay.once("ready-to-show", () => overlay?.showInactive());
    const keep = () => { if (overlay) { settings.overlay = overlay.getBounds(); save("reglages.json", settings); } };
    overlay.on("moved", keep); overlay.on("resized", keep); overlay.on("closed", () => { overlay = null; overlayVisible = false; push(); });
  }
  overlayVisible = true; lockOverlay(overlayLocked);
}
function lockOverlay(on: boolean) { overlayLocked = on; overlay?.setIgnoreMouseEvents(on, { forward: true }); push(); }
function toggleOverlay(v = !overlayVisible) { if (v) openOverlay(); else { overlay?.hide(); overlayVisible = false; push(); } }
function nextComp() { const ids = game.live.ranked.slice(0, 5).map((r) => r.comp.id), i = ids.indexOf(game.state.pinned ?? ""); game.command({ type: "pin", id: i === ids.length - 1 ? null : ids[i + 1]! }); push(); }

function command(c: Command) {
  if (game.command(c)) { if (["newGame", "endGame", "placement", "deleteGame"].includes(c.type)) save("parties.json", game.games); push(); return; }
  if (c.type === "scan") setScan(c.on);
  else if (c.type === "overlay") { if (c.visible !== undefined) toggleOverlay(c.visible); if (c.locked !== undefined) lockOverlay(c.locked); }
  else if (c.type === "overlayFocus") { overlay?.setFocusable(c.on); if (c.on) overlay?.focus(); }
  else if (c.type === "refresh") void refresh();
  else if (c.type === "appCheck") updates.check();
  else if (c.type === "appInstall") updates.install();
  else if (c.type === "lang") { settings.lang = c.lang; save("reglages.json", settings); game.setMeta(localize(game.meta, c.lang)); for (const w of windows()) w.webContents.send("meta"); push(); }
  else if (c.type === "zones") { settings.zonesManuelles = c.zones; found = null; settings.displayId = c.displayId; save("reglages.json", settings); push(); }
}

void app.whenReady().then(() => {
  settings = { zonesManuelles: null, lang: "en", displayId: null, overlay: null, ...load<Partial<Settings>>("reglages.json", {}) };
  game = new Session(localize(loadMeta(), settings.lang), load<GameLog[]>("parties.json", []));
  updates = new Updates(() => scanOn, () => push());
  electronSession.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ipcMain.handle("meta", () => game.meta); ipcMain.handle("view", view); ipcMain.handle("history", () => game.history());
  ipcMain.handle("capture", async (): Promise<Shot[]> => {
    const { src } = await grab(null);
    shots = new Map(src.map((s) => [s.display_id, s.thumbnail]));
    return src.map((s) => ({ image: s.thumbnail.toDataURL(), displayId: s.display_id, zones: settings.zonesManuelles && s.display_id === settings.displayId ? settings.zonesManuelles : zonesFor(s.thumbnail) }));
  });
  ipcMain.handle("check", (_e, displayId: string, z: Zones) => check(displayId, z));
  ipcMain.on("command", (_e, c: Command) => command(c));
  main = new BrowserWindow({ width: 1240, height: 820, minWidth: 900, minHeight: 600, backgroundColor: "#12151c", title: "JarvisTFT", autoHideMenuBar: true, webPreferences: web });
  for (const e of ["will-navigate"] as const) main.webContents.on(e, (ev) => ev.preventDefault());
  main.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void main.loadFile(join(__dirname, "index.html"));
  main.on("closed", () => app.quit());
  const keys: [string, () => void][] = [["Control+Shift+J", () => toggleOverlay()], ["Control+Shift+K", () => lockOverlay(!overlayLocked)], ["Control+Shift+L", nextComp], ["Control+Shift+S", () => setScan(!scanOn)]];
  for (const [k, f] of keys) if (!globalShortcut.register(k, f)) console.warn(`Raccourci déjà pris : ${k}`);
  if (!process.env.JARVIS_HORS_LIGNE) { updates.start(); if (Date.now() - game.meta.fetchedAt > DAY) void refresh(); setInterval(() => { if (Date.now() - game.meta.fetchedAt > DAY) void refresh(); }, 3600 * 1000); }
});
app.on("will-quit", () => { globalShortcut.unregisterAll(); scanOn = false; void ocr?.close(); });
