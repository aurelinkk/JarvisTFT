import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../core/bridge";
const api: Bridge = {
  meta: () => ipcRenderer.invoke("meta"), view: () => ipcRenderer.invoke("view"), history: () => ipcRenderer.invoke("history"), capture: () => ipcRenderer.invoke("capture"),
  testZones: (d, z) => ipcRenderer.invoke("testZones", d, z), send: (c) => ipcRenderer.send("command", c),
  onView: (cb) => void ipcRenderer.on("view", (_e, v) => cb(v)), onMeta: (cb) => void ipcRenderer.on("meta", () => cb()),
};
contextBridge.exposeInMainWorld("jarvis", api);
