import 'reflect-metadata';
import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { ACCESS, CurrentStaff, Public, RequirePermission, SessionOnly, type AccessPolicy } from '../../../src/common/auth/access.decorators';
import { StaffAccessGuard } from '../../../src/common/auth/staff-access.guard';

const TRUSTED = 'http://localhost:5173';
const staff = { id: 'u1', permissions: [{ code: 'transaction.view', scope: 'OWN' }] };

function build(policy: AccessPolicy | undefined, req: Partial<{ method: string; path: string; headers: Record<string, string> }>) {
  const reflector = { getAllAndOverride: jest.fn(() => policy) } as unknown as Reflector;
  const auth = { authenticate: jest.fn(async () => staff) };
  const config = { getOrThrow: jest.fn(() => `${TRUSTED},http://127.0.0.1:5173`) };
  const request = { method: 'GET', path: '/x', headers: {}, ...req } as Record<string, unknown>;
  const context = { getHandler: () => 'h', getClass: () => 'c', switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({}) }) } as unknown as ExecutionContext;
  return { guard: new StaffAccessGuard(reflector, auth as never, config as never), auth, request, context };
}

describe('access decorators', () => {
  it('store the policy metadata', () => {
    class C { @Public() a() {} @SessionOnly() b() {} @RequirePermission('x.y') c() {} }
    const meta = (name: 'a' | 'b' | 'c') => Reflect.getMetadata(ACCESS, Object.getOwnPropertyDescriptor(C.prototype, name)!.value as object);
    expect(meta('a')).toEqual({ kind: 'public' });
    expect(meta('b')).toEqual({ kind: 'session' });
    expect(meta('c')).toEqual({ kind: 'permission', code: 'x.y' });
  });
  it('CurrentStaff returns req.staff or throws 401', () => {
    class C { m(@CurrentStaff() _s: unknown) {} }
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, C, 'm');
    const factory = args[Object.keys(args)[0]].factory as (d: unknown, ctx: ExecutionContext) => unknown;
    const ctx = (req: object) => ({ switchToHttp: () => ({ getRequest: () => req }) }) as unknown as ExecutionContext;
    expect(factory(undefined, ctx({ staff }))).toBe(staff);
    expect(() => factory(undefined, ctx({}))).toThrow(UnauthorizedException);
  });
});

describe('StaffAccessGuard', () => {
  it('fails closed when a handler declares no policy', async () => {
    const { guard, context } = build(undefined, {});
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('allows public routes without authentication or Origin', async () => {
    const { guard, context, auth } = build({ kind: 'public' }, { method: 'POST', path: '/public/tracking' });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(auth.authenticate).not.toHaveBeenCalled();
  });
  it('treats /auth/* public routes as staff routes (Origin required for POST)', async () => {
    await expect(build({ kind: 'public' }, { method: 'POST', path: '/auth/login' }).guard.canActivate(build({ kind: 'public' }, { method: 'POST', path: '/auth/login' }).context)).rejects.toBeInstanceOf(ForbiddenException);
    const ok = build({ kind: 'public' }, { method: 'POST', path: '/auth/login', headers: { origin: TRUSTED } });
    await expect(ok.guard.canActivate(ok.context)).resolves.toBe(true);
  });
  it.each(['/AUTH/login', '/Auth/Login'])('applies the Origin check to %s as well (N-1)', async (path) => {
    const missing = build({ kind: 'public' }, { method: 'POST', path });
    await expect(missing.guard.canActivate(missing.context)).rejects.toBeInstanceOf(ForbiddenException);
    const foreign = build({ kind: 'public' }, { method: 'POST', path, headers: { origin: 'http://evil.test' } });
    await expect(foreign.guard.canActivate(foreign.context)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])('rejects %s without Origin on staff routes', async (method) => {
    const { guard, context, auth } = build({ kind: 'session' }, { method });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.authenticate).not.toHaveBeenCalled();
  });
  it('rejects an untrusted Origin even for GET', async () => {
    const { guard, context } = build({ kind: 'session' }, { headers: { origin: 'http://localhost:5174' } });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('authenticates session routes and attaches the principal', async () => {
    const { guard, context, request, auth } = build({ kind: 'session' }, {});
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(auth.authenticate).toHaveBeenCalledTimes(1);
    expect(request.staff).toBe(staff);
  });
  it('checks only the permission code (any scope) for permission routes', async () => {
    const ok = build({ kind: 'permission', code: 'transaction.view' }, { headers: { origin: TRUSTED } });
    await expect(ok.guard.canActivate(ok.context)).resolves.toBe(true);
    const denied = build({ kind: 'permission', code: 'user.manage' }, {});
    await expect(denied.guard.canActivate(denied.context)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('propagates authentication failures', async () => {
    const { guard, context, auth } = build({ kind: 'session' }, {});
    auth.authenticate.mockRejectedValueOnce(new UnauthorizedException());
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
