import { computed, signal } from '@angular/core';

export type UnlistenFn = () => void;

export interface DesktopEvent<T> {
  payload: T;
}

export type NoteFileFormat = 'txt' | 'md';

export interface NoteExportDirectoryInfo {
  directory: string;
  defaultDirectory: string;
}

export interface NoteExportFile {
  name: string;
  size: number;
  modifiedAt: string;
}

interface ElectronBridge {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  emit<T>(event: string, payload?: T): Promise<void>;
  listen<T>(
    event: string,
    callback: (event: DesktopEvent<T>) => void
  ): Promise<UnlistenFn>;
  onWindowFocus(callback: (focused: boolean) => void): UnlistenFn;
  onWindowMoved(callback: (position: { x: number; y: number }) => void): UnlistenFn;
  onGlobalCursorMove(callback: (position: { x: number; y: number }) => void): UnlistenFn;
  onCloseRequested(callback: () => void): UnlistenFn;
  setIgnoreMouseEvents(ignore: boolean): Promise<void>;
  moveDragging(x: number, y: number): Promise<void>;
  getPathForFile(file: File): string;
}

export function getDroppedFilePath(file: File): string {
  return window.desktopPet?.getPathForFile(file) ?? '';
}

declare global {
  interface Window {
    desktopPet?: ElectronBridge;
  }
}

export function isDesktopRuntime(): boolean {
  return Boolean(window.desktopPet);
}

export interface OsContext {
  processName: string;
  windowTitle: string;
  isFullscreen: boolean;
  isOnCall: boolean;
}

const DND_MANUAL_KEY = 'desktop-pet:dnd-manual';

function readManualDnd(): boolean {
  try {
    return localStorage.getItem(DND_MANUAL_KEY) === 'true';
  } catch {
    return false;
  }
}

export const osContext = signal<OsContext>({
  processName: '',
  windowTitle: '',
  isFullscreen: false,
  isOnCall: false
});
export const manualDnd = signal(readManualDnd());
export const isDndActive = computed(
  () => manualDnd() || osContext().isFullscreen || osContext().isOnCall
);

export function setManualDnd(enabled: boolean): void {
  manualDnd.set(enabled);
  try {
    localStorage.setItem(DND_MANUAL_KEY, String(enabled));
  } catch {
    // The override still applies for this session.
  }
}

export function invoke<T>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (!window.desktopPet) {
    return Promise.reject(new Error(`Desktop command "${command}" is unavailable in browser preview.`));
  }
  return window.desktopPet.invoke<T>(command, args);
}

export function emit<T>(event: string, payload?: T): Promise<void> {
  if (window.desktopPet) {
    return window.desktopPet.emit(event, payload);
  }
  window.dispatchEvent(new CustomEvent(`desktop-pet:${event}`, { detail: payload }));
  return Promise.resolve();
}

export function listen<T>(
  event: string,
  callback: (event: DesktopEvent<T>) => void
): Promise<UnlistenFn> {
  if (window.desktopPet) {
    return window.desktopPet.listen(event, callback);
  }
  const eventName = `desktop-pet:${event}`;
  const handler = (message: Event) => {
    callback({ payload: (message as CustomEvent<T>).detail });
  };
  window.addEventListener(eventName, handler);
  return Promise.resolve(() => window.removeEventListener(eventName, handler));
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === DND_MANUAL_KEY) manualDnd.set(readManualDnd());
  });
  void listen<OsContext>('os-context-update', event => osContext.set(event.payload))
    .catch(error => console.error('Failed to listen for OS context updates:', error));
}

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  save(): Promise<void>;
}

export async function load(
  name: string,
  _options?: { autoSave?: boolean }
): Promise<Store> {
  const values = new Map<string, unknown>();
  const storedValues = window.desktopPet
    ? await invoke<Record<string, unknown>>('store:load', { name })
    : JSON.parse(localStorage.getItem(`desktop-pet:${name}`) ?? '{}') as Record<string, unknown>;

  for (const [key, value] of Object.entries(storedValues)) {
    values.set(key, value);
  }

  return {
    get: async <T>(key: string) => values.get(key) as T | undefined,
    set: async <T>(key: string, value: T) => {
      values.set(key, value);
    },
    delete: async (key: string) => values.delete(key),
    save: async () => {
      const serialized = Object.fromEntries(values.entries());
      if (window.desktopPet) {
        await invoke<void>('store:save', { name, values: serialized });
      } else {
        localStorage.setItem(`desktop-pet:${name}`, JSON.stringify(serialized));
      }
    }
  };
}

export class LogicalSize {
  constructor(
    readonly width: number,
    readonly height: number
  ) {}
}

export class PhysicalPosition {
  constructor(
    readonly x: number,
    readonly y: number
  ) {}
}

export function getCurrentWindow() {
  return {
    show: () => invoke<void>('window:show'),
    setFocus: () => invoke<void>('window:focus'),
    setSize: (size: LogicalSize) =>
      invoke<void>('window:set-size', { width: size.width, height: size.height }),
    setPosition: (position: PhysicalPosition) =>
      invoke<void>('window:set-position', { x: position.x, y: position.y }),
    setAlwaysOnTop: (enabled: boolean) =>
      invoke<void>('window:set-always-on-top', { enabled }),
    startDragging: () => invoke<void>('window:start-dragging'),
    moveDragging: (x: number, y: number) =>
      window.desktopPet
        ? window.desktopPet.moveDragging(x, y)
        : Promise.reject(new Error('Window dragging is unavailable in browser preview.')),
    stopDragging: () => invoke<void>('window:stop-dragging'),
    setIgnoreMouseEvents: (ignore: boolean) =>
      window.desktopPet
        ? window.desktopPet.setIgnoreMouseEvents(ignore)
        : Promise.reject(new Error('Mouse pass-through is unavailable in browser preview.')),
    onFocusChanged: (
      callback: (event: { payload: boolean }) => void
    ): Promise<UnlistenFn> => {
      if (!window.desktopPet) return Promise.resolve(() => {});
      return Promise.resolve(
        window.desktopPet.onWindowFocus(focused => callback({ payload: focused }))
      );
    },
    onMoved: (
      callback: (event: { payload: { x: number; y: number } }) => void
    ): Promise<UnlistenFn> => {
      if (!window.desktopPet) return Promise.resolve(() => {});
      return Promise.resolve(
        window.desktopPet.onWindowMoved(position => callback({ payload: position }))
      );
    },
    onGlobalCursorMove: (
      callback: (position: { x: number; y: number }) => void
    ): UnlistenFn => {
      if (!window.desktopPet) return () => {};
      return window.desktopPet.onGlobalCursorMove(callback);
    },
    onCloseRequested: (callback: () => void): Promise<UnlistenFn> => {
      if (!window.desktopPet) return Promise.resolve(() => {});
      return Promise.resolve(window.desktopPet.onCloseRequested(callback));
    }
  };
}

export function isEnabled(): Promise<boolean> {
  return invoke<boolean>('autostart:is-enabled');
}

export function enable(): Promise<void> {
  return invoke<void>('autostart:enable');
}

export function disable(): Promise<void> {
  return invoke<void>('autostart:disable');
}

export function exportNoteTextFile(fileName: string, content: string): Promise<string> {
  return invoke<string>('notes:quick-export', { fileName, content });
}

export function saveNoteAsFile(
  fileName: string,
  content: string,
  format: NoteFileFormat
): Promise<{ canceled: boolean; filePath?: string }> {
  return invoke<{ canceled: boolean; filePath?: string }>(
    'notes:save-as',
    { fileName, content, format }
  );
}

export function getNoteExportDirectory(): Promise<NoteExportDirectoryInfo> {
  return invoke<NoteExportDirectoryInfo>('notes:export-directory:get');
}

export function chooseNoteExportDirectory(): Promise<{
  canceled: boolean;
  directory: string;
  defaultDirectory: string;
}> {
  return invoke<{
    canceled: boolean;
    directory: string;
    defaultDirectory: string;
  }>('notes:export-directory:choose');
}

export function resetNoteExportDirectory(): Promise<NoteExportDirectoryInfo> {
  return invoke<NoteExportDirectoryInfo>('notes:export-directory:reset');
}

export function listNoteExportFiles(): Promise<NoteExportFile[]> {
  return invoke<NoteExportFile[]>('notes:files:list');
}

export function openNoteExportFile(fileName: string): Promise<void> {
  return invoke<void>('notes:file:open', { fileName });
}

export function ocrClipboardImage(): Promise<string> {
  return invoke<string>('ocr:clipboard-image');
}

export function isPermissionGranted(): Promise<boolean> {
  return invoke<boolean>('notification:is-permission-granted');
}

export function requestPermission(): Promise<string> {
  return invoke<string>('notification:request-permission');
}

export function sendNotification(notification: {
  title: string;
  body: string;
}): Promise<void> {
  return invoke<void>('notification:send', notification);
}
