import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ErrorCode, type LicenseState, type LicenseStatusDto } from '@karbon/types';
import { DomainError, invalid } from '../../common/errors/domain-error.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InvalidLicenseError, type LicensePayload, verifyLicense } from './license-key.js';

export const TRIAL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Diferencia de reloj tolerada antes de avisar (ajustes de hora, cambios de zona, NTP). */
const CLOCK_TOLERANCE_MS = DAY_MS;

/**
 * Hora con la que se evalúa la licencia: la mayor entre el reloj del equipo y la más reciente
 * que ya vio el servidor. Atrasar el reloj de Windows no alarga la prueba ni una licencia.
 */
export function licenseClock(
  now: Date,
  lastSeen: Date | null,
): { effective: Date; clockBehind: boolean } {
  if (lastSeen === null || now.getTime() >= lastSeen.getTime()) {
    return { effective: now, clockBehind: false };
  }
  return {
    effective: lastSeen,
    clockBehind: lastSeen.getTime() - now.getTime() > CLOCK_TOLERANCE_MS,
  };
}

/**
 * Licenciamiento sin conexión: prueba de 30 días desde el primer arranque y licencias
 * firmadas (Ed25519) que se validan localmente. Vencida la licencia, el sistema sigue
 * mostrando y cobrando lo abierto, pero no permite abrir pedidos nuevos.
 */
@Injectable()
export class LicenseService {
  private readonly logger = new Logger(LicenseService.name);

  constructor(private readonly prisma: PrismaService) {}

  async status(clockNow = new Date()): Promise<LicenseStatusDto> {
    const settings = await this.prisma.restaurantSettings.findUnique({ where: { id: 1 } });
    const { effective: now, clockBehind } = await this.observe(
      clockNow,
      settings?.licenseClockAt ?? null,
    );
    if (clockBehind) {
      this.logger.warn('El reloj del equipo está atrasado: la licencia usa la última hora vista');
    }
    if (settings?.licenseKey) {
      try {
        return {
          ...this.describe(verifyLicense(settings.licenseKey), settings.branchId, now),
          clockBehind,
        };
      } catch (error) {
        // Una clave guardada inválida no debe dejar al negocio sin operar: se ignora.
        this.logger.warn(
          `Licencia guardada inválida: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const startedAt = settings?.setupCompletedAt ?? now;
    const elapsedDays = Math.floor((now.getTime() - startedAt.getTime()) / DAY_MS);
    const trialDaysLeft = Math.max(0, TRIAL_DAYS - elapsedDays);
    return {
      state: trialDaysLeft > 0 ? 'TRIAL' : 'EXPIRED',
      licensee: null,
      plan: null,
      maxTerminals: null,
      expiresAt: new Date(startedAt.getTime() + TRIAL_DAYS * DAY_MS).toISOString(),
      trialDaysLeft,
      clockBehind,
    };
  }

  async activate(key: string): Promise<LicenseStatusDto> {
    const settings = await this.prisma.restaurantSettings.findUniqueOrThrow({ where: { id: 1 } });
    let payload: LicensePayload;
    try {
      payload = verifyLicense(key);
    } catch (error) {
      if (error instanceof InvalidLicenseError)
        throw invalid(ErrorCode.LICENSE_INVALID, error.message);
      throw error;
    }
    // Con la hora efectiva: atrasar el reloj tampoco permite activar una clave ya vencida.
    const { effective, clockBehind } = await this.observe(new Date(), settings.licenseClockAt);
    const status = { ...this.describe(payload, settings.branchId, effective), clockBehind };
    if (status.state !== 'ACTIVE') {
      throw invalid(
        ErrorCode.LICENSE_INVALID,
        status.state === 'EXPIRED' ? 'La licencia ya venció' : 'La licencia es de otra instalación',
      );
    }
    await this.prisma.restaurantSettings.update({
      where: { id: 1 },
      data: { licenseKey: key.trim() },
    });
    return status;
  }

  /** Se llama antes de abrir un pedido nuevo. */
  async assertOperational(): Promise<void> {
    const { state } = await this.status();
    if (state === 'EXPIRED' || state === 'INVALID') {
      throw new DomainError(
        ErrorCode.LICENSE_INVALID,
        'La licencia venció. Actívala en Configuración → Sistema para seguir abriendo pedidos.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
  }

  /**
   * Calcula la hora efectiva y, si el reloj avanzó, guarda la nueva marca. Solo se escribe
   * cuando avanzó más de un minuto (la consulta de cada pedido no genera una escritura) y
   * nunca hacia atrás, aunque dos peticiones lleguen a la vez.
   */
  private async observe(
    now: Date,
    lastSeen: Date | null,
  ): Promise<{ effective: Date; clockBehind: boolean }> {
    const clock = licenseClock(now, lastSeen);
    if (lastSeen === null || now.getTime() - lastSeen.getTime() > 60_000) {
      await this.prisma.restaurantSettings.updateMany({
        where: { id: 1, OR: [{ licenseClockAt: null }, { licenseClockAt: { lt: now } }] },
        data: { licenseClockAt: now },
      });
    }
    return clock;
  }

  private describe(
    payload: LicensePayload,
    branchId: string,
    now: Date,
  ): Omit<LicenseStatusDto, 'clockBehind'> {
    let state: LicenseState = 'ACTIVE';
    if (payload.branchId !== null && payload.branchId !== branchId) state = 'INVALID';
    else if (payload.expiresAt !== null && Date.parse(payload.expiresAt) <= now.getTime()) {
      state = 'EXPIRED';
    }
    return {
      state,
      licensee: payload.licensee,
      plan: payload.plan,
      maxTerminals: payload.maxTerminals,
      expiresAt: payload.expiresAt,
      trialDaysLeft: null,
    };
  }
}
