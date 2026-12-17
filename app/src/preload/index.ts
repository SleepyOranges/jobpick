import { contextBridge, ipcRenderer } from 'electron'
import {
  CHANNELS,
  type AppState,
  type CaptureView,
  type ExportOptions,
  type ExportResult,
  type JobpickApi,
  type MatchOutcome,
  type ResumeImportPayload,
  type ResumeImportResult,
  type ResumeView,
} from '../../lib/ipc'
import type { Collection, JobRecord, Settings, Status } from '../../lib/schema'

const api: JobpickApi = {
  getState: () => ipcRenderer.invoke(CHANNELS.getState) as Promise<AppState>,
  onChange: (listener) => {
    const handler = (): void => listener()
    ipcRenderer.on(CHANNELS.changed, handler)
    return () => ipcRenderer.removeListener(CHANNELS.changed, handler)
  },
  onToast: (listener) => {
    const handler = (_event: unknown, message: string): void => listener(message)
    ipcRenderer.on('app:toast', handler)
    return () => ipcRenderer.removeListener('app:toast', handler)
  },
  updateRecord: (id, patch) => ipcRenderer.invoke(CHANNELS.updateRecord, id, patch) as Promise<JobRecord | null>,
  deleteRecord: (id) => ipcRenderer.invoke(CHANNELS.deleteRecord, id) as Promise<boolean>,
  mergeRecord: (duplicateId, keepId) => ipcRenderer.invoke(CHANNELS.mergeRecord, duplicateId, keepId) as Promise<boolean>,
  setStatus: (ids, status: Status) => ipcRenderer.invoke(CHANNELS.setStatus, ids, status) as Promise<number>,
  assignCollection: (ids, collectionId) => ipcRenderer.invoke(CHANNELS.assignCollection, ids, collectionId) as Promise<number>,
  createCollection: (name) => ipcRenderer.invoke(CHANNELS.createCollection, name) as Promise<Collection>,
  renameCollection: (id, name) => ipcRenderer.invoke(CHANNELS.renameCollection, id, name) as Promise<boolean>,
  deleteCollection: (id) => ipcRenderer.invoke(CHANNELS.deleteCollection, id) as Promise<boolean>,
  pasteCapture: (text, pageTitle) => ipcRenderer.invoke(CHANNELS.pasteCapture, text, pageTitle) as Promise<{ ok: boolean; error?: string }>,
  reextract: (recordId) => ipcRenderer.invoke(CHANNELS.reextract, recordId) as Promise<{ ok: boolean; error?: string }>,
  readCapture: (captureId) => ipcRenderer.invoke(CHANNELS.readCapture, captureId) as Promise<CaptureView | null>,
  updateSettings: (patch: Partial<Settings>) => ipcRenderer.invoke(CHANNELS.updateSettings, patch) as Promise<Settings>,
  setApiKey: (key) => ipcRenderer.invoke(CHANNELS.setApiKey, key) as Promise<boolean>,
  testModel: () => ipcRenderer.invoke(CHANNELS.testModel) as Promise<{ ok: boolean; message: string }>,
  testServer: () => ipcRenderer.invoke(CHANNELS.testServer) as Promise<{ ok: boolean; message: string }>,
  openDataDir: () => ipcRenderer.invoke(CHANNELS.openDataDir) as Promise<void>,
  exportCsv: (options: ExportOptions) => ipcRenderer.invoke(CHANNELS.exportCsv, options) as Promise<ExportResult>,
  pruneCaptures: () => ipcRenderer.invoke(CHANNELS.pruneCaptures) as Promise<number>,
  saveResume: (text) => ipcRenderer.invoke(CHANNELS.saveResume, text) as Promise<ResumeView>,
  importResume: (payload?: ResumeImportPayload) =>
    ipcRenderer.invoke(CHANNELS.importResume, payload) as Promise<ResumeImportResult>,
  matchRecord: (id) => ipcRenderer.invoke(CHANNELS.matchRecord, id) as Promise<MatchOutcome>,
}

contextBridge.exposeInMainWorld('jobpick', api)
