import { Inject, Injectable, Logger, UnauthorizedException, HttpException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import type { Request, Response } from 'express';
import { STAFF_AUTH, type StaffAuth } from './auth.factory.js';
import { PrincipalService } from './principal.service.js';
import { LoginLimiter } from './login-limiter.service.js';
import { DatabaseService } from '../../database/database.service.js';
import { accounts, auditLogs, departments, directorates, roles, sessions, users } from '../../database/schema/index.js';
import { ApiException } from '../../common/errors/api-exception.js';
import type { StaffPrincipal, StaffSession } from '../../common/auth/principal.js';
import type { LoginDto } from './dto/login.dto.js';
import type { ChangePasswordDto } from './dto/change-password.dto.js';

const ABSOLUTE_MS = 8 * 60 * 60_000;
// req.ip honours X-Forwarded-For only when TRUST_PROXY is configured; otherwise it is the socket address.
const clientIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? 'unknown';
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
  private async credentialSnapshot(username:string) {
    const rows=await this.database.db.select({userId:users.id,id:accounts.id,password:accounts.password}).from(users).innerJoin(accounts,and(eq(accounts.userId,users.id),eq(accounts.providerId,'credential'))).where(eq(users.username,username.toLowerCase())).limit(2);
    return rows.length===1?rows[0]:null;
  }
  async login(dto: LoginDto, req: Request, res: Response) {
    const ip=clientIp(req);
    this.limiter.check(ip,dto.username);
    // Detect a password reset/change overlapping sign-in, including when an old credential
    // was verified before the reset but the new session was inserted after revocation.
    const before=await this.credentialSnapshot(dto.username);
    const result = await this.auth.api.signInUsername({ body:{username:dto.username,password:dto.password,rememberMe:true}, headers:this.headers(req), asResponse:true });
    if (!result.ok) {
      await this.audit('auth.sign_in_failed',null);
      if (result.status === 429) throw new HttpException('Rate limited',429);
      if (result.status >= 500) throw new HttpException('Authentication unavailable',503);
      throw new ApiException('INVALID_CREDENTIALS');
    }
    const raw = await result.json() as {user?:{id?:string};token?:string};
    if (!raw.user?.id || !raw.token) throw new UnauthorizedException();
    const after=await this.credentialSnapshot(dto.username);
    if(!before||!after||before.userId!==raw.user.id||after.userId!==raw.user.id||before.id!==after.id||before.password!==after.password){
      await this.database.db.delete(sessions).where(eq(sessions.token,raw.token));
      await this.audit('auth.sign_in_failed',null);
      throw new ApiException('INVALID_CREDENTIALS');
    }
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
    this.limiter.succeeded(ip,dto.username);
    await this.audit('auth.sign_in',user.id);
    this.cookies(result.headers,res);
    return this.sessionView(user,session);
  }
  async authenticate(req: Request, res: Response) {
    if (!req.headers.cookie) throw new ApiException('SESSION_EXPIRED');
    const {headers,response} = await this.auth.api.getSession({headers:this.headers(req),query:{disableCookieCache:true,disableRefresh:true},returnHeaders:true});
    if (!response?.session || !response.user) throw new ApiException('SESSION_EXPIRED');
    const session = response.session;
    const expectedUser=req.headers['x-masar-session-user'];
    if(expectedUser!==undefined&&expectedUser!==response.user.id)throw new ApiException('SESSION_EXPIRED');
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
    if(req.method==='POST'&&req.path.toLowerCase().replace(/\/$/,'')==='/auth/refresh'){
      // Only renew after checking the live principal, absolute expiry and expected identity.
      const renewed=await this.auth.api.getSession({headers:this.headers(req),query:{disableCookieCache:true,disableRefresh:false},returnHeaders:true});
      if(!renewed.response?.session||renewed.response.user.id!==staff.id||renewed.response.session.id!==session.id)throw new ApiException('SESSION_EXPIRED');
      this.cookies(renewed.headers,res);
      return this.sessionView(staff,renewed.response.session);
    }
    this.cookies(headers,res);
    return this.sessionView(staff,session);
  }
  async profile(staff:StaffSession) {
    const db=this.database.db;
    const [role]=await db.select({name:roles.nameAr}).from(roles).where(eq(roles.code,staff.roleCode)).limit(1);
    const [department]=staff.departmentId?await db.select({name:departments.name}).from(departments).where(eq(departments.id,staff.departmentId)).limit(1):[];
    const [directorate]=staff.directorateId?await db.select({name:directorates.name}).from(directorates).where(eq(directorates.id,staff.directorateId)).limit(1):[];
    return {id:staff.id,name:staff.name,username:staff.username,roleName:role?.name??staff.roleCode,departmentName:department?.name??null,directorateName:directorate?.name??null};
  }
  async changePassword(staff:StaffSession,dto:ChangePasswordDto,req:Request,res:Response) {
    const ip=clientIp(req);
    this.limiter.check(ip,staff.username);
    const current=await this.auth.api.getSession({headers:this.headers(req),query:{disableCookieCache:true,disableRefresh:true}});
    if(!current?.session||current.user.id!==staff.id)throw new ApiException('SESSION_EXPIRED');
    const sessionId=current.session.id;
    // Hash before holding the DB locks; verify the current hash while holding them.
    const hash=await hashPassword(dto.newPassword);
    await this.database.db.transaction(async tx=>{
      const [user]=await tx.select({id:users.id,banned:users.banned,role:users.role}).from(users).where(eq(users.id,staff.id)).for('update');
      if(!user||user.banned)throw new ApiException('SESSION_EXPIRED');
      const [role]=await tx.select({active:roles.isActive}).from(roles).where(eq(roles.code,user.role)).limit(1);
      if(!role?.active)throw new ApiException('SESSION_EXPIRED');
      const [session]=await tx.select({id:sessions.id,createdAt:sessions.createdAt,expiresAt:sessions.expiresAt}).from(sessions).where(and(eq(sessions.id,sessionId),eq(sessions.userId,staff.id))).for('update');
      if(!session||session.expiresAt.getTime()<=Date.now()||Date.now()-session.createdAt.getTime()>=ABSOLUTE_MS)throw new ApiException('SESSION_EXPIRED');
      const credentials=await tx.select({id:accounts.id,password:accounts.password}).from(accounts).where(and(eq(accounts.userId,staff.id),eq(accounts.providerId,'credential'))).for('update');
      if(credentials.length!==1||!credentials[0].password)throw new ApiException('RELATED_RECORD_CONFLICT');
      const credential=credentials[0];
      if(!await verifyPassword({hash:credential.password!,password:dto.currentPassword}))throw new ApiException('CURRENT_PASSWORD_INVALID');
      if(dto.currentPassword.normalize('NFKC')===dto.newPassword.normalize('NFKC'))throw new ApiException('PASSWORD_UNCHANGED');
      // No password or hash is included in audit or response.
      await tx.update(accounts).set({password:hash,updatedAt:new Date()}).where(eq(accounts.id,credential.id));
      await tx.delete(sessions).where(eq(sessions.userId,staff.id));
      await tx.insert(auditLogs).values({actorId:staff.id,action:'auth.password_changed',entityType:'user',entityId:staff.id});
    });
    this.limiter.succeeded(ip,staff.username);
    // All sessions are already revoked. Cookie cleanup is best-effort and cannot undo a committed change.
    try {const result=await this.auth.api.signOut({headers:this.headers(req),asResponse:true});this.cookies(result.headers,res);}
    catch {this.logger.warn('Password change cookie cleanup failed');}
    return {reauthenticationRequired:true as const};
  }
  async logout(req: Request, res: Response, actorId?: string): Promise<void> {
    const result = await this.auth.api.signOut({headers:this.headers(req),asResponse:true});
    if (!result.ok) throw new HttpException('Sign-out unavailable',503);
    this.cookies(result.headers,res);
    await this.audit('auth.sign_out',actorId ?? null);
  }
}
