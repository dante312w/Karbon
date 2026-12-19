import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser, LoginResponse, PinUserOption } from '@karbon/types';
import type { Request, Response } from 'express';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user.js';
import { CurrentUser, Public } from '../../common/auth/decorators.js';
import { LoginDto, PinLoginDto, RefreshTokenDto } from './auth.dto.js';
import { AuthService, INVALID_REFRESH } from './auth.service.js';
import {
  clearRefreshCookie,
  readRefreshCookie,
  setRefreshCookie,
  wantsRefreshCookie,
} from './refresh-cookie.js';
import { TokenService } from './token.service.js';
import { CREDENTIALS_THROTTLE, sessionMetadata } from './session-metadata.js';

@ApiTags('Autenticación')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
  ) {}

  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ingreso con usuario y clave' })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    return this.deliver(
      request,
      response,
      await this.auth.login(dto.username, dto.password, sessionMetadata(request, dto.deviceName)),
    );
  }

  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('pin-login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ingreso rápido con PIN en terminales compartidas' })
  async pinLogin(
    @Body() dto: PinLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    return this.deliver(
      request,
      response,
      await this.auth.pinLogin(dto.userId, dto.pin, sessionMetadata(request, dto.deviceName)),
    );
  }

  @Public()
  @Get('pin-users')
  @ApiOperation({ summary: 'Usuarios con PIN para la pantalla de ingreso rápido' })
  pinUsers(): Promise<PinUserOption[]> {
    return this.auth.pinUsers();
  }

  @Public()
  @Throttle(CREDENTIALS_THROTTLE)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Renueva la sesión (rota el refresh token)' })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LoginResponse> {
    const token = this.refreshTokenOf(dto, request);
    if (!token) throw INVALID_REFRESH();
    try {
      return this.deliver(
        request,
        response,
        await this.auth.refresh(token, sessionMetadata(request)),
      );
    } catch (error) {
      // Una cookie que ya no sirve se borra: el siguiente arranque no la vuelve a intentar.
      if (wantsRefreshCookie(request)) clearRefreshCookie(request, response);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cierra la sesión del dispositivo' })
  async logout(
    @Body() dto: RefreshTokenDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const token = this.refreshTokenOf(dto, request);
    if (wantsRefreshCookie(request)) clearRefreshCookie(request, response);
    if (token) await this.auth.logout(token);
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Usuario autenticado y sus permisos' })
  me(@CurrentUser() user: AuthenticatedUser): Promise<AuthUser> {
    return this.auth.me(user);
  }

  /** El token del cuerpo (escritorio) o, para las apps web, el de la cookie. */
  private refreshTokenOf(dto: RefreshTokenDto, request: Request): string | null {
    if (dto.refreshToken) return dto.refreshToken;
    return wantsRefreshCookie(request) ? readRefreshCookie(request) : null;
  }

  /** Con cookie, el refresh token sale solo en `Set-Cookie`, nunca en el cuerpo. */
  private deliver(request: Request, response: Response, result: LoginResponse): LoginResponse {
    if (!wantsRefreshCookie(request) || result.refreshToken === null) return result;
    setRefreshCookie(request, response, result.refreshToken, this.tokens.refreshTtlMs);
    return { ...result, refreshToken: null };
  }
}
