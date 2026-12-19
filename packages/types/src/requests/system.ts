import type { IsoDateTime } from '../common.js';
import type { BusinessMode } from '../enums.js';

export interface SetupStatusDto {
  /** `true` en una instalación nueva: el escritorio muestra el asistente de primer arranque. */
  required: boolean;
  businessMode: BusinessMode;
  restaurantName: string;
}

export interface CompleteSetupRequest {
  restaurantName: string;
  businessMode: BusinessMode;
  adminName: string;
  adminUsername: string;
  adminPassword: string;
  adminPin?: string | null;
  /** Carga el catálogo de demostración del modo elegido. */
  loadDemoData?: boolean;
}

export type LicenseState = 'TRIAL' | 'ACTIVE' | 'EXPIRED' | 'INVALID';

export interface LicenseStatusDto {
  state: LicenseState;
  licensee: string | null;
  plan: string | null;
  maxTerminals: number | null;
  expiresAt: IsoDateTime | null;
  /** Días de prueba restantes cuando no hay licencia. */
  trialDaysLeft: number | null;
  /**
   * El reloj del equipo está más de un día detrás de la hora más reciente que vio el servidor.
   * La licencia se sigue calculando con esa hora: atrasar el reloj no devuelve días.
   */
  clockBehind: boolean;
}

export interface ActivateLicenseRequest {
  licenseKey: string;
}

export interface BackupDto {
  fileName: string;
  sizeBytes: number;
  createdAt: IsoDateTime;
  reason: 'SCHEDULED' | 'CASH_CLOSE' | 'MANUAL' | 'PRE_RESTORE' | 'PRE_UPDATE';
}

/** Copia cifrada de cada respaldo en una USB o carpeta fuera de los datos del programa. */
export interface ExternalBackupStatusDto {
  configured: boolean;
  directory: string | null;
  /** La carpeta está en el mismo disco que los datos: no protege si el disco falla. */
  sameDiskAsData: boolean;
  lastCopyAt: IsoDateTime | null;
  /** Último error al copiar (USB desconectada, sin espacio…); `null` si la última copia salió bien. */
  lastError: string | null;
}

/** Prueba de restauración: el último respaldo se restaura en una base aparte y se revisa. */
export interface BackupVerificationDto {
  checkedAt: IsoDateTime;
  fileName: string | null;
  ok: boolean;
  message: string;
}

export interface BackupStatusDto {
  external: ExternalBackupStatusDto;
  verification: BackupVerificationDto | null;
}

export interface ConfigureExternalBackupRequest {
  /** Ruta absoluta de la carpeta (por ejemplo `E:\Respaldos Karbon`). */
  directory: string;
  /** Clave para cifrar las copias (mínimo 12 caracteres). Se pide al restaurar en otro equipo. */
  password: string;
}

export interface RestoreExternalBackupRequest {
  password: string;
}

export interface CertificateInfoDto {
  /** `true` si el servidor atiende HTTPS con la CA local. */
  httpsEnabled: boolean;
  httpsUrls: string[];
  caFingerprint: string | null;
  /**
   * Modo solo HTTPS: los demás equipos de la red solo entran por HTTPS (este equipo sigue
   * por HTTP en 127.0.0.1). Solo puede estar activo si `httpsEnabled`.
   */
  httpsOnly: boolean;
}

export interface UpdateHttpsOnlyRequest {
  enabled: boolean;
}
