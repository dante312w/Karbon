import { Module } from '@nestjs/common';
import { BackupService } from './backup.service.js';
import { BackupsController } from './backups.controller.js';
import { ExternalBackupService } from './external-backup.service.js';
import { MaintenanceModeService } from './maintenance-mode.js';
import { MaintenanceService } from './maintenance.service.js';
import { SystemController } from './system.controller.js';
import { HttpsOnlyController } from './tls/https-only.controller.js';
import { TlsService } from './tls/tls.service.js';

@Module({
  controllers: [SystemController, BackupsController, HttpsOnlyController],
  providers: [
    MaintenanceService,
    MaintenanceModeService,
    BackupService,
    ExternalBackupService,
    TlsService,
  ],
  exports: [TlsService, MaintenanceModeService],
})
export class SystemModule {}
