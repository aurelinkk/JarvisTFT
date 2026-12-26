import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, nativeImage, net, screen, shell, session as electronSession, type NativeImage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Check, Command, Shot, View } from "../core/bridge";
import { Icons, IGNORED, inventory, readBench, readBoard, SIDE, type IconFile } from "../core/icons";
import { checkMeta, fetchMeta, localize } from "../core/meta";
import type { GameLog } from "../core/report";
import { autoZones, findPlace, parseSlot, places, titleBar, zoneList, type Pixels, type Place, type Zone, type Zones } from "../core/scan";
import { Session } from "../core/session";
import type { Frame } from "../core/tracker";
import { buildModel } from "../core/score";
import { readTeam } from "../core/team";
import { emptyState, type Lang, type Meta } from "../core/types";
import { Updates } from "./maj";
import { Ocr } from "./ocr";

interface Settings { zonesMain: Zones | null; lang: Lang; displayId: string | null; overlay: { x: number; y: number; width: number; height: number } | null }
const DAY = 20 * 3600 * 1000, SCAN_MS = 300;
if (process.env.JARVIS_DONNEES) app.setPath("userData", process.env.JARVIS_DONNEES);
if (!app.requestSingleInstanceLock()) app.quit();

const file = (n: string) => join(app.getPath("userData"), n);
function load<T>(n: string, d: T): T { try { return JSON.parse(readFileSync(file(n), "utf8")) as T; } catch { return d; } }
/** Écrit à côté puis renomme : une coupure ne laisse jamais un fichier à moitié écrit. */
function save(n: string, x: unknown) { mkdirSync(app.getPath("userData"), { recursive: true }); writeFileSync(file(n + ".tmp"), JSON.stringify(x)); renameSync(file(n + ".tmp"), file(n)); }

let main: BrowserWindow | null = null, overlay: BrowserWindow | null = null, game: Session, settings: Settings, updates: Updates;
let scanOk = false, shots = new Map<string, { img: NativeImage; place: Place | null }>();
/** Où est le jeu : l'écran, et ce qui l'entoure sur cet écran. */
let spot: { id: string; place: Place; band: number } | null = null, lastPlace: Place | null = null;
let icons: Icons, learned: Record<string, string> = {}, nextItems = 0;
let scanOn = false, scanStatus = "Arrêtée", dataStatus = "", overlayVisible = false, overlayLocked = false, ocr: Ocr | null = null;

function loadMeta(): Meta {
  const bundled = JSON.parse(readFileSync(join(app.getAppPath(), "data", "meta.json"), "utf8")) as Meta;
  const local = existsSync(file("meta.json")) ? load<Meta | null>("meta.json", null) : null;
  return local && local.format === 3 && checkMeta(local).length === 0 && local.fetchedAt > bundled.fetchedAt ? local : bundled;
}
const loadIcons = () => new Icons(JSON.parse(readFileSync(join(app.getAppPath(), "data", "icones.json"), "utf8")) as IconFile, learned);
const view = (): View => ({
  ...game.view(), scan: { on: scanOn, status: scanStatus, ok: scanOk, manual: !!settings.zonesMain }, lang: settings.lang, app: updates.view,
  unknownItems: scanOn ? game.unknownItems.map((rgb) => ({ rgb, image: picture(rgb) })) : [], learnedItems: Object.keys(learned).length,
  data: { set: game.meta.set, updatedAt: game.meta.updatedAt, fetchedAt: game.meta.fetchedAt, comps: game.meta.comps.length, status: dataStatus },
  overlay: { visible: overlayVisible, locked: overlayLocked },
});
/** Icône réduite (RVB) en image affichable. */
function picture(rgb: string): string {
  const s = Buffer.from(rgb, "base64"), px = Buffer.alloc(SIDE * SIDE * 4, 255);
  for (let i = 0; i < SIDE * SIDE; i++) { px[i * 4] = s[i * 3 + 2]!; px[i * 4 + 1] = s[i * 3 + 1]!; px[i * 4 + 2] = s[i * 3]!; }
  return nativeImage.createFromBitmap(px, { width: SIDE, height: SIDE }).toDataURL();
}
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
  return { data: c.toBitmap(), width: s.width, height: s.height, bgr: true };
}; };
async function grab(displayId: string | null) {
  const displays = screen.getAllDisplays(), d = displays.find((x) => String(x.id) === displayId) ?? screen.getPrimaryDisplay();
  const thumbnailSize = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const src = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
  return { src, one: src.find((s) => s.display_id === String(d.id)) ?? src[0] };
}
const bandOf = (img: NativeImage) => { const { width, height } = img.getSize(1), c = img.crop({ x: 0, y: 0, width, height: Math.min(80, height) }); return titleBar({ data: c.toBitmap(), width, height: c.getSize(1).height }); };
const zonesAt = (img: NativeImage, p: Place): Zones => { const { width, height } = img.getSize(1); return autoZones(width, height, p.top, p.bottom); };
/** Cherche le jeu dans une capture : la bonne place est celle où round, niveau et or se lisent. `quick` : sans barre des tâches. */
async function locate(img: NativeImage, quick = false): Promise<Place | null> {
  const list = places(img.getSize(1).height, bandOf(img), lastPlace).filter((p) => !quick || !p.bottom || p === lastPlace);
  const p = await findPlace(list, (x) => ocr!.probe(cropOf(img), zonesAt(img, x))); if (p) lastPlace = p;
  return p;
}
/** Vrai si une fenêtre de JarvisTFT recouvre une des zones : on lirait notre propre texte. */
function covered(w: BrowserWindow | null, displayId: string, zones: Zone[]): boolean {
  if (!w || w.isDestroyed() || !w.isVisible() || w.isMinimized()) return false;
  const d = screen.getAllDisplays().find((x) => String(x.id) === displayId)?.bounds, b = w.getBounds(); if (!d) return false;
  return zones.some((z) => { const x = d.x + z.x * d.width, y = d.y + z.y * d.height; return b.x < x + z.w * d.width && b.x + b.width > x && b.y < y + z.h * d.height && b.y + b.height > y; });
}
/** Nombre de choses reconnues : sert à trouver l'écran du jeu. */
const scoreOf = (f: Frame) => (f.round ? 2 : 0) + (f.level ? 1 : 0) + (f.gold !== null ? 1 : 0) + (f.shop?.filter((s) => s && s !== "?").length ?? 0) + Object.keys(f.traits ?? {}).length;
async function check(displayId: string, z: Zones): Promise<Check> {
  const shot = shots.get(displayId); if (!shot) throw new Error("reprends une capture");
  const { img, place } = shot; z = { ...z, traits: place ? zonesAt(img, place).traits : [] };
  ocr ??= await Ocr.create();
  const raw: Record<string, string> = {}, f = await ocr.read(cropOf(img), z, game.meta, raw), { width: W, height: H } = img.getSize(1), m = game.meta;
  const auto = place ? zonesAt(img, place) : null, crop = cropOf(img), board = auto && readBoard(crop(auto.board), auto.k, icons), name = (id: string | null) => (id?.startsWith(IGNORED) ? "consommable" : id ? m.items[id]?.name ?? id : "?");
  const png = (r: Zone) => img.crop({ x: Math.round(r.x * W), y: Math.round(r.y * H), width: Math.max(4, Math.round(r.w * W)), height: Math.max(4, Math.round(r.h * H)) }).toDataURL();
  const value: Record<string, string> = { round: f.round ?? "?", level: String(f.level ?? "?"), gold: String(f.gold ?? "?") };
  z.shop.forEach((_, i) => { value[`shop${i}`] = raw[`shop${i}`] ? m.units[parseSlot(raw[`shop${i}`]!, m)]?.name ?? "?" : "vide"; });
  const rows = zoneList(z).map((x) => ({ key: x.key, label: x.label, image: png(x.zone), raw: raw[x.key] ?? "", value: value[x.key]! }));
  for (const [i, t] of (f.rows ?? []).entries()) rows.push({ key: `trait${i}`, label: `Trait ${i + 1}`, image: png({ ...t.row.wide, x: t.row.count.x, w: t.row.wide.x + t.row.wide.w - t.row.count.x }), raw: t.raw, value: `${t.n} ${m.traits[t.id]!.name}` });
  if (place && !f.rows?.length) rows.push({ key: "trait0", label: "Traits", image: png(zonesAt(img, place).traits[0]![1]!.wide), raw: "", value: "?" });
  if (auto) {
    for (const [i, b] of auto.bench.entries()) { const s = readBench(crop(b), icons); if (s) rows.push({ key: `bench${i}`, label: `Banc d'objets ${i + 1}`, image: png(b), raw: `${Math.round(s.score * 100)} %`, value: name(s.id) }); }
    if (!board) rows.push({ key: "items", label: "Objets portés", image: png({ ...auto.board, h: auto.board.h / 20 }), raw: "", value: "non lus : combat ou board vide" });
    for (const [i, s] of (board?.strips ?? []).entries()) rows.push({ key: `items${i}`, label: `Champion équipé ${i + 1}`, image: png({ x: auto.board.x + s.x / W, y: auto.board.y + s.y / H, w: s.w / W, h: s.h / H }), raw: s.slots.map((x) => `${Math.round(x.score * 100)} %`).join(", "), value: s.slots.map((x) => name(x.id)).join(", ") });
  }
  if (auto && f.traits) {
    const st = { ...emptyState(), round: f.round ?? "4-1", level: f.level ?? 8, traits: f.traits, hidden: f.traitRows ? Math.max(0, f.traitRows - Object.keys(f.traits).length) : null, over: !!f.traitMore && f.traitRows === Object.keys(f.traits).length + f.traitMore }, r = readTeam(st, board && !board.partial ? board.pieces : null, m, buildModel(m.comps));
    const value = r?.deduced.best.map((id) => { const p = r.stars?.get(id), i = p ? p.indexOf(Math.max(...p)) : -1; return `${m.units[id]!.name}${p && p[i]! >= 0.8 ? ` ${"★".repeat(i + 1)}` : ""}`; }).join(", ");
    rows.push({ key: "team", label: "Champions posés", image: png(auto.traits[0]![0]!.wide), raw: r ? `${r.deduced.exact} équipe${r.deduced.exact > 1 ? "s" : ""} avec ces traits, sûr à ${Math.round(r.deduced.p * 100)} %` : "", value: value ?? "?" });
  }
  return { score: scoreOf(f), rows, place: !place ? "jeu introuvable" : place.top || place.bottom ? `jeu trouvé, ${[place.top && `barre de titre de ${place.top} px`, place.bottom && `barre des tâches de ${place.bottom} px`].filter(Boolean).join(", ")}` : "jeu trouvé, plein écran" };
}
let blind = 0, noRound = 0, tries = 0;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function scanStep(): Promise<string> {
  const { src, one } = await grab(settings.zonesMain ? settings.displayId : spot?.id ?? null);
  if (!one || one.thumbnail.isEmpty()) throw new Error("capture d'écran impossible");
  let img = one.thumbnail;
  // La fenêtre du jeu a changé (plein écran, autre taille) : on la cherche à nouveau.
  if (spot && bandOf(img) !== spot.band) spot = null;
  if (!spot && (!settings.zonesMain || tries % 10 === 0)) {
    // Recherche rapide à chaque passage, complète un passage sur cinq.
    for (const s of settings.zonesMain ? [one] : src) {
      if (s.thumbnail.isEmpty()) continue;
      const place = await locate(s.thumbnail, tries % 5 !== 0);
      if (place) { spot = { id: s.display_id, place, band: bandOf(s.thumbnail) }; img = s.thumbnail; break; }
    }
  }
  tries = spot ? 0 : tries + 1;
  if (!spot && !settings.zonesMain) { scanOk = false; await wait(700); return "TFT non reconnu à l'écran"; }
  const auto = spot ? zonesAt(img, spot.place) : null, z: Zones = settings.zonesMain ? { ...settings.zonesMain, traits: auto?.traits ?? [] } : auto!;
  const id = spot?.id ?? one.display_id, main8 = zoneList(z).map((x) => x.zone);
  if (main?.isFocused() && covered(main, id, main8) || overlayVisible && covered(overlay, id, main8)) { scanOk = false; return main?.isFocused() ? "En pause : cette fenêtre cache le jeu" : "En pause : l'overlay cache le round, l'or ou la boutique, déplace-le"; }
  const hideTraits = overlayVisible && covered(overlay, id, z.traits.flatMap((r) => r.slice(1, 9).map((t) => t.name)));
  const f = await ocr!.read(cropOf(img), hideTraits ? { ...z, traits: [] } : z, game.meta);
  if (!scanOn) return scanStatus;
  // Round et niveau restent affichés presque toute la partie. S'ils manquent, le jeu a peut-être changé de taille : on cherche
  // mieux, sans lâcher la place actuelle. Si le round manque aussi longtemps, le jeu a bougé ou s'est fermé.
  blind = f.round && f.level ? 0 : blind + 1; noRound = f.round ? 0 : noRound + 1;
  if (spot && blind >= 10) {
    blind = 0; const p = await locate(img), n = p && (p.top !== spot.place.top || p.bottom !== spot.place.bottom) ? await ocr!.probe(cropOf(img), zonesAt(img, p)) : 0;
    if (n === 3) spot = { ...spot, place: p! }; else lastPlace = spot.place;
  }
  if (noRound > 40) { spot = null; noRound = 0; }
  scanOk = scoreOf(f) >= 2;
  let moved = game.frame(f);
  // Objets : une fois par seconde. Si une de nos fenêtres cache une partie du board, une absence ne prouve rien.
  if (auto && scanOk && f.round && Date.now() > nextItems) {
    nextItems = Date.now() + 1000;
    const crop = cropOf(img), board = readBoard(crop(auto.board), auto.k, icons), seen = [auto.board, ...auto.bench];
    if (board) {
      const inv = inventory(board, auto.bench.map((b) => readBench(crop(b), icons)));
      inv.partial ||= !!main?.isFocused() && covered(main, id, seen) || overlayVisible && covered(overlay, id, seen);
      moved = game.inventory(inv, icons.known) || moved;
      if (!hideTraits) moved = game.field({ pieces: inv.partial ? null : board.pieces, bench: board.bench }) || moved;
    }
  }
  if (moved) push();
  return !scanOk ? "TFT non reconnu à l'écran" : (f.shop ? "Boutique lue" : "Partie lue, boutique fermée") + (hideTraits ? ". L'overlay cache tes traits, déplace-le" : "");
}
async function scanLoop() {
  while (scanOn) {
    const t0 = Date.now(), ok = scanOk;
    try {
      ocr ??= await Ocr.create();
      const status = await scanStep(); if (!scanOn) break;
      if (status !== scanStatus || ok !== scanOk) { scanStatus = status; push(); }
    } catch (e) { scanStatus = `Erreur de lecture : ${(e as Error).message}`; push(); await wait(3000); }
    await wait(Math.max(60, SCAN_MS - (Date.now() - t0)));
  }
}
/** Enregistre la capture dans Images/JarvisTFT, sans la colonne des joueurs, pour signaler une erreur de lecture. */
function saveShot(displayId: string) {
  const img = shots.get(displayId)?.img; if (!img) return;
  const { width, height } = img.getSize(1), px = img.toBitmap(), from = Math.round(width * 0.85), y0 = Math.round(height * 0.08), y1 = Math.round(height * 0.8);
  for (let y = y0; y < y1; y++) px.fill(0, (y * width + from) * 4, (y + 1) * width * 4);
  const dir = join(app.getPath("pictures"), "JarvisTFT"), f = join(dir, `capture-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`);
  mkdirSync(dir, { recursive: true }); writeFileSync(f, nativeImage.createFromBitmap(px, { width, height }).toPNG()); shell.showItemInFolder(f);
}
function setScan(on: boolean) { if (on === scanOn) return; scanOn = on; scanOk = false; spot = null; tries = 0; scanStatus = on ? "Démarrage…" : "Arrêtée"; push(); if (on) void scanLoop(); else updates.resume(); }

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
  else if (c.type === "learnItem") { const id = c.id ?? `${IGNORED}${Date.now()}`; if (c.id && !game.meta.items[c.id]) return; learned[id] = c.rgb; icons.add(id, c.rgb); save("icones-apprises.json", learned); push(); }
  else if (c.type === "forgetItems") { learned = {}; icons = loadIcons(); save("icones-apprises.json", learned); push(); }
  else if (c.type === "saveShot") saveShot(c.displayId);
  else if (c.type === "refresh") void refresh();
  else if (c.type === "appCheck") updates.check();
  else if (c.type === "appInstall") updates.install();
  else if (c.type === "lang") { settings.lang = c.lang; save("reglages.json", settings); game.setMeta(localize(game.meta, c.lang)); for (const w of windows()) w.webContents.send("meta"); push(); }
  else if (c.type === "zones") { settings.zonesMain = c.zones; spot = null; tries = 0; settings.displayId = c.displayId; save("reglages.json", settings); push(); }
}

void app.whenReady().then(() => {
  settings = { zonesMain: null, lang: "en", displayId: null, overlay: null, ...load<Partial<Settings>>("reglages.json", {}) };
  game = new Session(localize(loadMeta(), settings.lang), load<GameLog[]>("parties.json", []));
  learned = load<Record<string, string>>("icones-apprises.json", {}); icons = loadIcons();
  updates = new Updates(() => scanOn, () => push());
  electronSession.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ipcMain.handle("meta", () => game.meta); ipcMain.handle("view", view); ipcMain.handle("history", () => game.history());
  ipcMain.handle("capture", async (): Promise<Shot[]> => {
    const { src } = await grab(null);
    ocr ??= await Ocr.create(); shots = new Map();
    const out: Shot[] = [];
    for (const s of src) {
      const img = s.thumbnail, place = await locate(img); shots.set(s.display_id, { img, place });
      out.push({ image: img.toDataURL(), displayId: s.display_id, zones: settings.zonesMain && s.display_id === settings.displayId ? settings.zonesMain : zonesAt(img, place ?? { top: bandOf(img), bottom: 0 }) });
    }
    return out;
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
