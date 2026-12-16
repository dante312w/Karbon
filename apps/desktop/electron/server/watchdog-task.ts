import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Argumento con el que la tarea programada abre Karbon (sin ventana, respeta "Salir"). */
export const WATCHDOG_ARG = '--vigilante';
/** El desinstalador borra todas las tareas con este prefijo (una por usuario de Windows). */
export const WATCHDOG_TASK_PREFIX = 'Karbon POS vigilante';

export function watchdogTaskName(userName: string): string {
  return `${WATCHDOG_TASK_PREFIX} - ${userName.replace(/[\\/:*?"<>|]/g, '_')}`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Tarea de Windows que cada minuto abre Karbon si no está abierto. Con XML (y no con las
 * opciones de `schtasks`) porque por defecto una tarea no arranca con el portátil en batería
 * y se detiene a las 72 horas; aquí no hay límite de tiempo y, mientras el Karbon que abrió
 * siga vivo, Windows no lanza otro (IgnoreNew). Corre en la sesión del usuario, sin permisos
 * de administrador.
 */
export function buildWatchdogTaskXml(options: { executable: string; userId: string }): string {
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Vuelve a abrir Karbon POS si se cierra o falla, para que celulares, cocina y demás terminales sigan atendidos.</Description>
  </RegistrationInfo>
  <Triggers>
    <TimeTrigger>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>2026-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${escapeXml(options.userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(options.executable)}</Command>
      <Arguments>${WATCHDOG_ARG}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

function currentUser(): { userName: string; userId: string } {
  const userName = userInfo().username;
  const domain = process.env.USERDOMAIN;
  return { userName, userId: domain ? `${domain}\\${userName}` : userName };
}

/** Crea o actualiza la tarea (la ruta del ejecutable cambia si se reinstala en otra carpeta). */
export async function installWatchdog(executable: string): Promise<void> {
  const { userName, userId } = currentUser();
  const folder = await mkdtemp(join(tmpdir(), 'karbon-vigilante-'));
  const xmlFile = join(folder, 'tarea.xml');
  try {
    // schtasks exige el XML en UTF-16 con BOM.
    const xml = buildWatchdogTaskXml({ executable, userId });
    await writeFile(
      xmlFile,
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]),
    );
    await run('schtasks', ['/Create', '/TN', watchdogTaskName(userName), '/XML', xmlFile, '/F'], {
      windowsHide: true,
      timeout: 30_000,
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function removeWatchdog(): Promise<void> {
  const name = watchdogTaskName(currentUser().userName);
  if (!(await isWatchdogInstalled())) return;
  await run('schtasks', ['/Delete', '/TN', name, '/F'], { windowsHide: true, timeout: 30_000 });
}

export async function isWatchdogInstalled(): Promise<boolean> {
  try {
    await run('schtasks', ['/Query', '/TN', watchdogTaskName(currentUser().userName)], {
      windowsHide: true,
      timeout: 30_000,
    });
    return true;
  } catch {
    return false;
  }
}
