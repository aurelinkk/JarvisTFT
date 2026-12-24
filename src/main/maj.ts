import { app, net } from "electron";
import { autoUpdater } from "electron-updater";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AppUpdate } from "../core/bridge";

const EVERY = 3 * 3600 * 1000;
/** Mises à jour de l'appli depuis les versions publiées sur GitHub. Rien n'est téléchargé ni installé pendant une partie lue. */
export class Updates {
  view: AppUpdate = { version: app.getVersion(), state: "aucune", next: null, percent: 0, message: "" };
  /** Seule la version installée sait se remplacer : le zip n'a pas de désinstallateur à côté de lui. */
  private installed = app.isPackaged && process.platform === "win32" && existsSync(join(dirname(process.execPath), `Uninstall ${app.getName()}.exe`));
  constructor(private busy: () => boolean, private changed: () => void) {
    if (!this.installed) { this.view.state = "manuelle"; return; }
    autoUpdater.autoDownload = false; autoUpdater.autoInstallOnAppQuit = true; autoUpdater.logger = null;
    autoUpdater.on("update-not-available", () => this.set({ state: "aucune", message: "Tu as la dernière version." }));
    autoUpdater.on("update-available", (i) => { this.set({ state: "attente", next: i.version, message: "" }); this.resume(); });
    autoUpdater.on("download-progress", (p) => { const percent = Math.floor(p.percent); if (percent !== this.view.percent) this.set({ percent }); });
    autoUpdater.on("update-downloaded", (i) => this.set({ state: "prete", next: i.version, percent: 100 }));
    autoUpdater.on("error", (e) => this.set({ state: "erreur", message: !net.isOnline() ? "Pas de connexion internet." : /404|No published versions/i.test(e.message) ? "Aucune version accessible en ligne." : `Mise à jour impossible : ${e.message.split("\n")[0]!.slice(0, 160)}` }));
  }
  private set(x: Partial<AppUpdate>) { Object.assign(this.view, x); this.changed(); }
  start() { if (!this.installed) return; this.check(); setInterval(() => this.check(), EVERY); }
  check() {
    if (!this.installed || !["aucune", "erreur"].includes(this.view.state)) return;
    this.set({ state: "recherche", message: "" });
    // Les échecs passent par l'événement « error ».
    autoUpdater.checkForUpdates().catch(() => {});
  }
  /** À rappeler quand la lecture s'arrête : lance le téléchargement mis en attente. */
  resume() {
    if (this.view.state !== "attente" || this.busy()) return;
    this.set({ state: "telechargement", percent: 0 }); autoUpdater.downloadUpdate().catch(() => {});
  }
  install() { if (this.view.state === "prete") autoUpdater.quitAndInstall(true, true); }
}
