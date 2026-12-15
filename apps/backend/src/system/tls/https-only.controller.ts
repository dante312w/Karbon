import { Body, Controller, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type CertificateInfoDto, Permission, type UpdateHttpsOnlyRequest } from '@karbon/types';
import { IsBoolean } from 'class-validator';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user.js';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators.js';
import { AuditService } from '../../modules/audit/audit.service.js';
import { TlsService } from './tls.service.js';

export class UpdateHttpsOnlyDto implements UpdateHttpsOnlyRequest {
  @IsBoolean()
  enabled!: boolean;
}

@ApiTags('Sistema')
@ApiBearerAuth()
@Controller('system/https-only')
export class HttpsOnlyController {
  constructor(
    private readonly tls: TlsService,
    private readonly audit: AuditService,
  ) {}

  @Put()
  @RequirePermissions(Permission.SETTINGS_WRITE)
  @ApiOperation({ summary: 'Activa o desactiva el modo solo HTTPS para la red local' })
  async update(
    @Body() dto: UpdateHttpsOnlyDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CertificateInfoDto> {
    const info = await this.tls.setHttpsOnly(dto.enabled);
    await this.audit.log({
      userId: user.id,
      action: dto.enabled ? 'system.https_only.enable' : 'system.https_only.disable',
      entity: 'system',
      entityId: 'https-only',
    });
    return info;
  }
}
