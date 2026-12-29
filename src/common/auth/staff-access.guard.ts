import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { ACCESS, type AccessPolicy } from './access.decorators.js';
import type { StaffRequest } from './principal.js';
import { StaffAuthService } from '../../modules/auth/auth.service.js';

@Injectable()
export class StaffAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly auth: StaffAuthService, private readonly config: ConfigService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<AccessPolicy>(ACCESS,[context.getHandler(),context.getClass()]);
    if (!policy) throw new ForbiddenException(); // Fail closed, every endpoint declares its policy.
    const req = context.switchToHttp().getRequest<StaffRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    // All unsafe staff routes (including login/logout) must carry an explicitly trusted browser Origin.
    // Express matches routes case-insensitively, so the prefix check must too.
    const staffRoute = policy.kind !== 'public' || req.path.toLowerCase().startsWith('/auth/');
    const trusted = this.config.getOrThrow<string>('STAFF_ORIGINS').split(',');
    if (staffRoute && req.headers.origin && !trusted.includes(req.headers.origin)) throw new ForbiddenException();
    if (staffRoute && !['GET','HEAD','OPTIONS'].includes(req.method) && !req.headers.origin) throw new ForbiddenException();
    if (policy.kind === 'public') return true;
    req.staff = await this.auth.authenticate(req,res);
    if (policy.kind === 'permission' && !req.staff.permissions.some(grant=>grant.code===policy.code)) throw new ForbiddenException();
    return true;
  }
}
