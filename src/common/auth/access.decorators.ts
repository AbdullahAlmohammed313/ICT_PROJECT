import { createParamDecorator, ExecutionContext, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { StaffRequest } from './principal.js';
export const ACCESS = 'masar:access';
export type AccessPolicy = { kind: 'public' } | { kind: 'session' } | { kind: 'permission'; code: string };
export const Public = () => SetMetadata(ACCESS, { kind: 'public' } satisfies AccessPolicy);
export const SessionOnly = () => SetMetadata(ACCESS, { kind: 'session' } satisfies AccessPolicy);
export const RequirePermission = (code: string) => SetMetadata(ACCESS, { kind: 'permission', code } satisfies AccessPolicy);
export const CurrentStaff = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const staff = ctx.switchToHttp().getRequest<StaffRequest>().staff;
  if (!staff) throw new UnauthorizedException();
  return staff;
});
