import { Inject, Injectable, Logger, UnauthorizedException, HttpException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { STAFF_AUTH, type StaffAuth } from './auth.factory.js';
import { PrincipalService } from './principal.service.js';
import { LoginLimiter } from './login-limiter.service.js';
import { DatabaseService } from '../../database/database.service.js';
import { auditLogs, sessions } from '../../database/schema/index.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { StaffPrincipal, StaffSession } from '../../common/auth/principal.js';
import type { LoginDto } from './dto/login.dto.js';

const ABSOLUTE_MS = 8 * 60 * 60_000;
@Injectable()
export class StaffAuthService {
  private readonly logger = new Logger(StaffAuthService.name);
  constructor(@Inject(STAFF_AUTH) private readonly auth: StaffAuth, private readonly principal: PrincipalService, private readonly limiter: LoginLimiter, private readonly database: DatabaseService) {}
  private headers(req: Request): Headers {
    const headers = new Headers();
    if (req.headers.cookie) headers.set('cookie',req.headers.cookie);
    if (req.headers.origin) headers.set('origin',req.headers.origin);
    return headers;
  }
  private cookies(headers: Headers, res: Response): void {
    for (const cookie of headers.getSetCookie()) res.append('Set-Cookie',cookie);
    res.setHeader('Cache-Control','no-store');
  }
  private async audit(action: string, actorId: string | null): Promise<void> {
    // Never log password, username of unknown user, tokens, cookies or request payloads.
    try { await this.database.db.insert(auditLogs).values({action,actorId,entityType:'auth'}); }
    catch { this.logger.warn('Authentication audit write failed'); }
  }
  private sessionView(staff: StaffPrincipal, session: { createdAt: Date | string; expiresAt: Date | string }): StaffSession {
    return { ...staff, expiresAt: new Date(session.expiresAt).toISOString(), absoluteExpiresAt: new Date(new Date(session.createdAt).getTime()+ABSOLUTE_MS).toISOString() };
  }
  async login(dto: LoginDto, req: Request, res: Response) {
    this.limiter.check(req.socket.remoteAddress ?? 'unknown',dto.username);
    const result = await this.auth.api.signInUsername({ body:{username:dto.username,password:dto.password,rememberMe:true}, headers:this.headers(req), asResponse:true });
    if (!result.ok) {
      await this.audit('auth.sign_in_failed',null);
      if (result.status === 429) throw new HttpException('Rate limited',429);
      if (result.status >= 500) throw new HttpException('Authentication unavailable',503);
      throw new ApiException('INVALID_CREDENTIALS');
    }
    const raw = await result.json() as {user?:{id?:string};token?:string};
    if (!raw.user?.id || !raw.token) throw new UnauthorizedException();
    let user;
    try { user = await this.principal.load(raw.user.id); }
    catch (error) {
      await this.database.db.delete(sessions).where(eq(sessions.token,raw.token));
      await this.audit('auth.sign_in_failed',null);
      if (error instanceof UnauthorizedException) throw new ApiException('INVALID_CREDENTIALS');
      throw error;
    }
    const [session] = await this.database.db.select({createdAt:sessions.createdAt,expiresAt:sessions.expiresAt}).from(sessions).where(eq(sessions.token,raw.token)).limit(1);
    if (!session) throw new ApiException('SESSION_EXPIRED');
    await this.audit('auth.sign_in',user.id);
    this.cookies(result.headers,res);
    return this.sessionView(user,session);
  }
  async authenticate(req: Request, res: Response) {
    if (!req.headers.cookie) throw new ApiException('SESSION_EXPIRED');
    const {headers,response} = await this.auth.api.getSession({headers:this.headers(req),query:{disableCookieCache:true,disableRefresh:req.path==='/auth/logout'},returnHeaders:true});
    if (!response?.session || !response.user) throw new ApiException('SESSION_EXPIRED');
    const session = response.session;
    if (Date.now() - new Date(session.createdAt).getTime() >= ABSOLUTE_MS) {
      await this.database.db.delete(sessions).where(eq(sessions.id,session.id));
      throw new ApiException('SESSION_EXPIRED');
    }
    let staff;
    try { staff = await this.principal.load(response.user.id); }
    catch (error) {
      if (error instanceof UnauthorizedException) {
        await this.database.db.delete(sessions).where(eq(sessions.id,session.id));
        throw new ApiException('SESSION_EXPIRED');
      }
      throw error;
    }
    this.cookies(headers,res);
    return this.sessionView(staff,session);
  }
  async logout(req: Request, res: Response, actorId?: string): Promise<void> {
    const result = await this.auth.api.signOut({headers:this.headers(req),asResponse:true});
    if (!result.ok) throw new HttpException('Sign-out unavailable',503);
    this.cookies(result.headers,res);
    await this.audit('auth.sign_out',actorId ?? null);
  }
}
