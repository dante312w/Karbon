import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type BackupDto,
  type BackupStatusDto,
  type BackupVerificationDto,
  type ConfigureExternalBackupRequest,
  Permission,
  type RestoreExternalBackupRequest,
} from '@karbon/types';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { AuthenticatedUser } from '../common/auth/authenticated-user.js';
import { CurrentUser, RequirePermissions } from '../common/auth/decorators.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { MIN_BACKUP_PASSWORD_LENGTH } from './backup-crypto.js';
import { BackupService } from './backup.service.js';
import { ExternalBackupService } from './external-backup.service.js';

export class ConfigureExternalBackupDto implements ConfigureExternalBackupRequest {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  directory!: string;

  @IsString()
  @MinLength(MIN_BACKUP_PASSWORD_LENGTH, {
    message: `La clave de respaldos debe tener al menos ${String(MIN_BACKUP_PASSWORD_LENGTH)} caracteres`,
  })
  @MaxLength(200)
  password!: string;
}

export class RestoreExternalBackupDto implements RestoreExternalBackupRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

@ApiTags('Sistema')
@ApiBearerAuth()
@Controller('backups')
export class BackupsController {
  constructor(
    private readonly backups: BackupService,
    private readonly external: ExternalBackupService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({ summary: 'Respaldos disponibles (más recientes primero)' })
  list(): Promise<BackupDto[]> {
    return this.backups.list();
  }

  @Get('status')
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({ summary: 'Copia externa y última prueba de restauración' })
  status(): Promise<BackupStatusDto> {
    return this.backups.status();
  }

  @Put('external')
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Activa la copia cifrada de los respaldos en una carpeta externa' })
  async configureExternal(
    @Body() dto: ConfigureExternalBackupDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BackupStatusDto> {
    await this.backups.configureExternal(dto.directory, dto.password);
    // La carpeta queda en la bitácora; la clave nunca.
    await this.audit.log({
      userId: user.id,
      action: 'backup.external.configure',
      entity: 'backup',
      entityId: 'external',
      metadata: { directory: dto.directory },
    });
    return this.backups.status();
  }

  @Delete('external')
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Desactiva la copia externa (las copias ya hechas no se borran)' })
  async disableExternal(@CurrentUser() user: AuthenticatedUser): Promise<BackupStatusDto> {
    await this.external.disable();
    await this.audit.log({
      userId: user.id,
      action: 'backup.external.disable',
      entity: 'backup',
      entityId: 'external',
    });
    return this.backups.status();
  }

  @Get('external')
  @RequirePermissions(Permission.SETTINGS_READ)
  @ApiOperation({ summary: 'Copias cifradas en la carpeta externa (más recientes primero)' })
  listExternal(): Promise<BackupDto[]> {
    return this.external.list();
  }

  @Post('external/:fileName/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Restaura una copia externa con la clave de respaldos' })
  async restoreExternal(
    @Param('fileName') fileName: string,
    @Body() dto: RestoreExternalBackupDto,
  ): Promise<void> {
    await this.backups.restoreExternal(fileName, dto.password);
  }

  @Post('verify')
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Prueba restaurar el último respaldo en una base aparte' })
  verify(): Promise<BackupVerificationDto> {
    return this.backups.verify();
  }

  @Post()
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Respalda la base de datos ahora' })
  async create(@CurrentUser() user: AuthenticatedUser): Promise<BackupDto> {
    const backup = await this.backups.create('MANUAL');
    await this.audit.log({
      userId: user.id,
      action: 'backup.create',
      entity: 'backup',
      entityId: backup.fileName,
    });
    return backup;
  }

  @Post(':fileName/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Restaura un respaldo (guarda antes el estado actual)' })
  async restore(@Param('fileName') fileName: string): Promise<void> {
    // No se audita en la base: la restauración la reemplaza (queda en el log del servidor y
    // el estado previo en el respaldo "antes de restaurar").
    await this.backups.restore(fileName);
  }
}
