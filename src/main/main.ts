import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, net, screen, session as electronSession, type NativeImage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Command, Shot, View } from "../core/bridge";
import { checkMeta, fetchMeta } from "../core/meta";
import type { GameLog } from "../core/report";
import { DEFAULT_ZONES, type Pixels, type Zone, type Zones } from "../core/scan";
import { Session } from "../core/session";
import type { Meta } from "../core/types";
import { Ocr } from "./ocr";

interface Settings { zones: Zones | null; displayId: string | null; overlay: { x: number; y: number; width: number; height: number } | null }
const DAY = 20 * 3600 * 1000, SCAN_MS = 300;
if (process.env.JARVIS_DONNEES) app.setPath("userData", process.env.JARVIS_DONNEES);
if (!app.requestSingleInstanceLock()) app.quit();

const file = (n: string) => join(app.getPath("userData"), n);
function load<T>(n: string, d: T): T { try { return JSON.parse(readFileSync(file(n), "utf8")) as T; } catch { return d; } }
/** Écrit à côté puis renomme : une coupure ne laisse jamais un fichier à moitié écrit. */
function save(n: string, x: unknown) { mkdirSync(app.getPath("userData"), { recursive: true }); writeFileSync(file(n + ".tmp"), JSON.stringify(x)); renameSync(file(n + ".tmp"), file(n)); }

let main: BrowserWindow | null = null, overlay: BrowserWindow | null = null, game: Session, settings: Settings;
let scanOn = false, scanStatus = "Arrêtée", dataStatus = "", overlayVisible = false, overlayLocked = false, ocr: Ocr | null = null;

function loadMeta(): Meta {
  const bundled = JSON.parse(readFileSync(join(app.getAppPath(), "data", "meta.json"), "utf8")) as Meta;
  const local = existsSync(file("meta.json")) ? load<Meta | null>("meta.json", null) : null;
  return local && local.format === 1 && checkMeta(local).length === 0 && local.fetchedAt > bundled.fetchedAt ? local : bundled;
}
const view = (): View => ({
  ...game.view(), scan: { on: scanOn, status: scanStatus, calibrated: !!settings.zones },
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
    save("meta.json", m); game.setMeta(m); dataStatus = "";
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
async function scanLoop() {
  while (scanOn) {
    const t0 = Date.now();
    try {
      ocr ??= await Ocr.create();
      const { one } = await grab(settings.displayId);
      if (!one || one.thumbnail.isEmpty()) throw new Error("capture d'écran impossible");
      const f = await ocr.read(cropOf(one.thumbnail), settings.zones ?? DEFAULT_ZONES, game.meta);
      if (!scanOn) break;
      const status = f.shop ? "Boutique lue" : f.round || f.gold !== null ? "Partie lue, boutique fermée" : "Rien de lisible : TFT est-il affiché ?";
      const changed = game.frame(f);
      if (changed || status !== scanStatus) { scanStatus = status; push(); }
    } catch (e) { scanStatus = `Erreur de lecture : ${(e as Error).message}`; push(); await new Promise((r) => setTimeout(r, 3000)); }
    await new Promise((r) => setTimeout(r, Math.max(60, SCAN_MS - (Date.now() - t0))));
  }
}
function setScan(on: boolean) { if (on === scanOn) return; scanOn = on; scanStatus = on ? "Démarrage…" : "Arrêtée"; push(); if (on) void scanLoop(); }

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
  else if (c.type === "zones") { settings.zones = c.zones; settings.displayId = c.displayId; save("reglages.json", settings); push(); }
}

void app.whenReady().then(() => {
  settings = { zones: null, displayId: null, overlay: null, ...load<Partial<Settings>>("reglages.json", {}) };
  game = new Session(loadMeta(), load<GameLog[]>("parties.json", []));
  electronSession.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ipcMain.handle("meta", () => game.meta); ipcMain.handle("view", view); ipcMain.handle("history", () => game.history());
  ipcMain.handle("capture", async (): Promise<Shot[]> => {
    const { src } = await grab(null);
    return src.map((s) => { const { width, height } = s.thumbnail.getSize(); return { image: s.thumbnail.toDataURL(), displayId: s.display_id, width, height, zones: settings.zones ?? DEFAULT_ZONES }; });
  });
  ipcMain.handle("testZones", async (_e, displayId: string, z: Zones) => { ocr ??= await Ocr.create(); const { one } = await grab(displayId); if (!one) throw new Error("capture impossible"); return ocr.read(cropOf(one.thumbnail), z, game.meta); });
  ipcMain.on("command", (_e, c: Command) => command(c));
  main = new BrowserWindow({ width: 1240, height: 820, minWidth: 900, minHeight: 600, backgroundColor: "#12151c", title: "JarvisTFT", autoHideMenuBar: true, webPreferences: web });
  for (const e of ["will-navigate"] as const) main.webContents.on(e, (ev) => ev.preventDefault());
  main.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  void main.loadFile(join(__dirname, "index.html"));
  main.on("closed", () => app.quit());
  const keys: [string, () => void][] = [["Control+Shift+J", () => toggleOverlay()], ["Control+Shift+K", () => lockOverlay(!overlayLocked)], ["Control+Shift+L", nextComp], ["Control+Shift+S", () => setScan(!scanOn)]];
  for (const [k, f] of keys) if (!globalShortcut.register(k, f)) console.warn(`Raccourci déjà pris : ${k}`);
  if (!process.env.JARVIS_HORS_LIGNE) { if (Date.now() - game.meta.fetchedAt > DAY) void refresh(); setInterval(() => { if (Date.now() - game.meta.fetchedAt > DAY) void refresh(); }, 3600 * 1000); }
});
app.on("will-quit", () => { globalShortcut.unregisterAll(); scanOn = false; void ocr?.close(); });
