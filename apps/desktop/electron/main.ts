import { appendFile } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP_APP_ORIGIN } from '@karbon/types';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  type OpenDialogOptions,
  protocol,
  session,
  shell,
} from 'electron';
import {
  type DesktopAppInfo,
  IpcChannel,
  type PrintHtmlRequest,
  type SavePdfRequest,
} from '../shared/bridge';
import {
  type DesktopPreferences,
  PREFERENCES_FILE,
  readPreferences,
  shouldWatchdogLaunchContinue,
  writePreferences,
} from './desktop-preferences';
import { listPrinters, printHtml, savePdf } from './printing';
import { rendererCsp } from './renderer-csp';
import { ServerSupervisor } from './server/supervisor';
import { installWatchdog, removeWatchdog, WATCHDOG_ARG } from './server/watchdog-task';
import { KarbonTray } from './tray';

/** URL del renderer en desarrollo (`--renderer-url=http://localhost:5173`). */
const rendererUrl = process.argv
  .find((arg) => arg.startsWith('--renderer-url='))
  ?.slice('--renderer-url='.length);

/** Lo abrió la tarea vigilante de Windows porque Karbon no estaba abierto (KRB-13). */
const launchedByWatchdog = process.argv.includes(WATCHDOG_ARG);

/** Arranque automático con Windows o por el vigilante: el servidor sube sin mostrar la ventana. */
const startHidden = process.argv.includes('--hidden') || launchedByWatchdog;

/**
 * Instalación real (o `--embedded` en desarrollo): este equipo es el servidor del
 * restaurante. En desarrollo normal se usa el backend de `npm run dev`.
 */
const embedded = app.isPackaged || process.argv.includes('--embedded');

// Una instalación real y el desarrollo en el mismo equipo no comparten base de datos.
if (!app.isPackaged)
  app.setPath('userData', join(app.getPath('appData'), 'Karbon POS (desarrollo)'));

const supervisor = embedded ? new ServerSupervisor() : null;

/** El vigilante solo existe en la instalación real de Windows. */
const watchdogAvailable = embedded && app.isPackaged && process.platform === 'win32';
const preferencesFile = join(app.getPath('userData'), PREFERENCES_FILE);
let preferences: DesktopPreferences = readPreferences(preferencesFile);
let serverUrl = process.env.KARBON_SERVER_URL ?? 'http://localhost:3000';

const RENDERER_DIR = join(import.meta.dirname, '..', 'dist');
const APP_SCHEME = new URL(DESKTOP_APP_ORIGIN).protocol.replace(':', '');

let mainWindow: BrowserWindow | null = null;
let tray: KarbonTray | null = null;
let quitting = false;
let hintShown = false;

/**
 * El build se sirve por un protocolo propio (`app://karbon`) y no por `file://`: así tiene un
 * origen estable que el CORS del backend puede aceptar y no expone el sistema de archivos.
 */
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function serveRendererBuild(): void {
  protocol.handle(APP_SCHEME, (request) => {
    const { pathname } = new URL(request.url);
    const filePath = join(
      RENDERER_DIR,
      decodeURIComponent(pathname === '/' ? '/index.html' : pathname),
    );
    const pathFromRoot = relative(RENDERER_DIR, filePath);
    if (pathFromRoot.startsWith('..') || isAbsolute(pathFromRoot)) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString()).then((response) => {
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', rendererCsp(serverUrl));
      return new Response(response.body, { status: response.status, headers });
    });
  });
}

function isAppNavigation(url: string): boolean {
  return url.startsWith(rendererUrl ?? `${DESKTOP_APP_ORIGIN}/`);
}

function showMainWindow(): void {
  if (!mainWindow) {
    mainWindow = createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1366,
    height: 850,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#0e0b17',
    title: 'Karbon POS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  window.once('ready-to-show', () => {
    window.show();
  });

  // Cerrar la ventana no apaga el servidor: los celulares siguen trabajando.
  window.on('close', (event) => {
    if (quitting || !supervisor) return;
    event.preventDefault();
    window.hide();
    if (!hintShown) {
      hintShown = true;
      tray?.showBalloon('Karbon sigue atendiendo a los celulares desde la bandeja del sistema.');
    }
  });
  window.on('closed', () => {
    mainWindow = null;
  });
  // Si el renderer de la caja se cae (memoria, GPU…), se recarga en lugar de quedar en blanco.
  window.webContents.on('render-process-gone', (_event, details) => {
    logDesktop(`La ventana se cerró inesperadamente (${details.reason}); recargando`);
    if (!quitting && details.reason !== 'clean-exit') window.reload();
  });

  // Los enlaces externos se abren en el navegador del sistema, nunca dentro de la app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAppNavigation(url)) event.preventDefault();
  });

  void window.loadURL(rendererUrl ?? `${DESKTOP_APP_ORIGIN}/index.html`);
  return window;
}

/** Registro de la app de escritorio (el del servidor va en logs/server.log). */
function logDesktop(message: string): void {
  if (!supervisor) return;
  const line = `${new Date().toISOString()} ${message}\n`;
  void appendFile(join(supervisor.paths.logsDir, 'escritorio.log'), line).catch(() => undefined);
}

function savePreferences(next: DesktopPreferences): void {
  preferences = next;
  try {
    writePreferences(preferencesFile, next);
  } catch (error) {
    logDesktop(`No se pudieron guardar las preferencias: ${String(error)}`);
  }
}

/** Crea, actualiza o borra la tarea vigilante según la preferencia. */
async function syncWatchdog(): Promise<void> {
  if (!watchdogAvailable) return;
  if (preferences.reopenIfClosed) await installWatchdog(process.execPath);
  else await removeWatchdog();
}

async function setReopenIfClosed(enabled: boolean): Promise<boolean> {
  if (!watchdogAvailable) return false;
  const previous = preferences;
  savePreferences({ ...preferences, reopenIfClosed: enabled });
  try {
    await syncWatchdog();
  } catch (error) {
    savePreferences(previous);
    logDesktop(`No se pudo configurar el vigilante: ${String(error)}`);
    throw new Error('Windows no permitió configurar la reapertura automática de Karbon.', {
      cause: error,
    });
  }
  tray?.update(supervisor?.status ?? { state: 'starting', message: null, waiterAppUrls: [] });
  return preferences.reopenIfClosed;
}

/** "Salir" desde la bandeja apaga el servidor de toda la red: se confirma antes. */
async function confirmQuit(): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    title: 'Karbon POS',
    message: '¿Apagar Karbon POS?',
    detail: `Los celulares, la cocina y las demás terminales se quedan sin servicio.${
      watchdogAvailable && preferences.reopenIfClosed
        ? ' Karbon no se volverá a abrir solo hasta que lo abras de nuevo.'
        : ''
    }`,
    buttons: ['Apagar', 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return;
  savePreferences({ ...preferences, stoppedByUser: true });
  quitting = true;
  app.quit();
}

function registerIpcHandlers(): void {
  ipcMain.handle(IpcChannel.APP_INFO, (): DesktopAppInfo => ({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    serverUrl,
    autoStart: app.getLoginItemSettings().openAtLogin,
    reopenIfClosed: watchdogAvailable ? preferences.reopenIfClosed : null,
  }));
  ipcMain.handle(IpcChannel.LIST_PRINTERS, (event) => listPrinters(event.sender));
  ipcMain.handle(IpcChannel.PRINT_HTML, (_event, request: PrintHtmlRequest) => printHtml(request));
  ipcMain.handle(IpcChannel.SAVE_PDF, (event, request: SavePdfRequest) =>
    savePdf(request, BrowserWindow.fromWebContents(event.sender)),
  );
  ipcMain.handle(IpcChannel.SET_AUTO_START, (_event, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] });
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle(IpcChannel.SET_REOPEN_IF_CLOSED, (_event, enabled: boolean) =>
    setReopenIfClosed(enabled),
  );
  ipcMain.handle(IpcChannel.CHOOSE_FOLDER, async (event, title: string) => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title,
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
}

/** Apagado ordenado: backend primero, luego PostgreSQL (checkpoint limpio). */
async function shutdown(): Promise<void> {
  try {
    await supervisor?.stop();
  } finally {
    app.exit(0);
  }
}

if (launchedByWatchdog && !shouldWatchdogLaunchContinue(preferences)) {
  // Se apagó a propósito desde la bandeja, o la opción está desactivada.
  app.exit(0);
} else if (!app.requestSingleInstanceLock()) {
  // Ya está abierto (lo habitual cuando el vigilante revisa cada minuto).
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (!argv.includes(WATCHDOG_ARG)) showMainWindow();
  });

  // Abrirlo a mano o con Windows borra la marca de "Salir": el vigilante vuelve a cuidarlo.
  if (!launchedByWatchdog && preferences.stoppedByUser) {
    savePreferences({ ...preferences, stoppedByUser: false });
  }

  // Un error inesperado del proceso principal se registra en lugar de mostrar un diálogo
  // que dejaría la caja bloqueada sin nadie que lo cierre.
  process.on('uncaughtException', (error) => {
    logDesktop(`Error no controlado: ${error.stack ?? String(error)}`);
  });

  void app.whenReady().then(async () => {
    // Ningún permiso del navegador (cámara, micrófono, geolocalización…) se concede por defecto.
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
    serveRendererBuild();
    registerIpcHandlers();

    if (supervisor) {
      await supervisor.prepare();
      serverUrl = supervisor.serverUrl;
      if (launchedByWatchdog) logDesktop('Karbon se reabrió automáticamente (vigilante)');
      tray = new KarbonTray(supervisor.paths.trayIcon, {
        open: showMainWindow,
        quit: () => void confirmQuit(),
        reopenIfClosed: () => (watchdogAvailable ? preferences.reopenIfClosed : null),
        setReopenIfClosed: (enabled) => {
          void setReopenIfClosed(enabled).catch((error: unknown) => {
            void dialog.showMessageBox({
              type: 'error',
              title: 'Karbon POS',
              message: error instanceof Error ? error.message : String(error),
            });
          });
        },
      });
      tray.update(supervisor.status);
      supervisor.onChange((status) => {
        tray?.update(status);
      });
      void supervisor.start();
      syncWatchdog().catch((error: unknown) => {
        logDesktop(`No se pudo configurar el vigilante: ${String(error)}`);
      });
    }

    if (!startHidden) showMainWindow();

    app.on('activate', showMainWindow);
  });

  app.on('before-quit', (event) => {
    quitting = true;
    if (!supervisor) return;
    event.preventDefault();
    void shutdown();
  });

  app.on('window-all-closed', () => {
    // Con servidor embebido la app vive en la bandeja; sin él, cerrar la ventana es salir.
    if (!supervisor && process.platform !== 'darwin') app.quit();
  });
}
