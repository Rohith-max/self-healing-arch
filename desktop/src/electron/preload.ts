import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, RuntimeInfo } from "../shared/types";

const desktopBridge: DesktopBridge = {
  getRuntimeInfo: () => ipcRenderer.invoke("desktop:get-runtime-info") as Promise<RuntimeInfo>,
  saveApiKey: (value) =>
    ipcRenderer.invoke("desktop:save-api-key", value) as Promise<{
      persisted: boolean;
      apiKeyConfigured: boolean;
    }>,
  openExternal: (url) => ipcRenderer.invoke("desktop:open-external", url) as Promise<void>,
};

contextBridge.exposeInMainWorld("desktop", desktopBridge);
