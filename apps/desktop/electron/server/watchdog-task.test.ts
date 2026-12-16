import { describe, expect, it } from 'vitest';
import {
  buildWatchdogTaskXml,
  WATCHDOG_ARG,
  WATCHDOG_TASK_PREFIX,
  watchdogTaskName,
} from './watchdog-task';

describe('tarea vigilante de Windows', () => {
  const xml = buildWatchdogTaskXml({
    executable: 'C:\\Program Files\\Karbon & Co\\Karbon POS.exe',
    userId: 'CAJA\\María <caja>',
  });

  it('abre Karbon cada minuto, sin límite de tiempo y también con batería', () => {
    expect(xml).toContain('<Interval>PT1M</Interval>');
    expect(xml).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>');
    expect(xml).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>');
    expect(xml).toContain('<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>');
    expect(xml).toContain('<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>');
    expect(xml).toContain(`<Arguments>${WATCHDOG_ARG}</Arguments>`);
  });

  it('corre en la sesión del usuario y sin permisos de administrador', () => {
    expect(xml).toContain('<LogonType>InteractiveToken</LogonType>');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
  });

  it('escapa la ruta y el usuario', () => {
    expect(xml).toContain('<Command>C:\\Program Files\\Karbon &amp; Co\\Karbon POS.exe</Command>');
    expect(xml).toContain('<UserId>CAJA\\María &lt;caja&gt;</UserId>');
  });

  it('un nombre de tarea por usuario, con el prefijo que borra el desinstalador', () => {
    expect(watchdogTaskName('caja')).toBe(`${WATCHDOG_TASK_PREFIX} - caja`);
    expect(watchdogTaskName('a/b:c')).toBe(`${WATCHDOG_TASK_PREFIX} - a_b_c`);
  });
});
