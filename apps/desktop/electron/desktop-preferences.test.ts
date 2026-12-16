import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  readPreferences,
  shouldWatchdogLaunchContinue,
  writePreferences,
} from './desktop-preferences';

const folders: string[] = [];
function tempFile(): string {
  const folder = mkdtempSync(join(tmpdir(), 'karbon-prefs-'));
  folders.push(folder);
  return join(folder, 'escritorio.json');
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe('preferencias del escritorio', () => {
  it('por defecto el vigilante está activo y nadie apagó Karbon', () => {
    expect(readPreferences(tempFile())).toEqual({ reopenIfClosed: true, stoppedByUser: false });
  });

  it('guarda y lee; ignora valores dañados', () => {
    const file = tempFile();
    writePreferences(file, { reopenIfClosed: false, stoppedByUser: true });
    expect(readPreferences(file)).toEqual({ reopenIfClosed: false, stoppedByUser: true });
    writeFileSync(file, '{"reopenIfClosed":"si","stoppedByUser":true}');
    expect(readPreferences(file)).toEqual({ reopenIfClosed: true, stoppedByUser: true });
    writeFileSync(file, 'no es json');
    expect(readPreferences(file)).toEqual({ reopenIfClosed: true, stoppedByUser: false });
  });

  it('el vigilante no reabre si se apagó a propósito o si la opción está desactivada', () => {
    expect(shouldWatchdogLaunchContinue({ reopenIfClosed: true, stoppedByUser: false })).toBe(true);
    expect(shouldWatchdogLaunchContinue({ reopenIfClosed: true, stoppedByUser: true })).toBe(false);
    expect(shouldWatchdogLaunchContinue({ reopenIfClosed: false, stoppedByUser: false })).toBe(
      false,
    );
  });
});
