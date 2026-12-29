import 'reflect-metadata';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { Subject } from 'rxjs';
import spec from '../../../docs/contracts/openapi.v1.json';
import { ACCESS } from '../../../src/common/auth/access.decorators';
import { HealthController } from '../../../src/modules/health/health.controller';
import { NotificationsController } from '../../../src/modules/notifications/notifications.controller';
import { NotificationStreamService } from '../../../src/modules/notifications/notification-stream.service';
import { TransactionsController } from '../../../src/modules/transactions/transactions.controller';
import { actionPermissions, type Action } from '../../../src/modules/transactions/transaction-lifecycle.service';

describe('HealthController', () => {
  it('live is static; ready pings the database and maps failures to 503', async () => {
    const db = { ping: jest.fn().mockResolvedValue(undefined) };
    const c = new HealthController(db as never);
    expect(c.live()).toEqual({ data: { status: 'ok' }, message: expect.any(String) });
    await expect(c.ready()).resolves.toEqual({ data: { status: 'ok' }, message: expect.any(String) });
    db.ping.mockRejectedValueOnce(new Error('connection refused: password=x'));
    await expect(c.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('NotificationsController.streamUpdates (SSE)', () => {
  afterEach(() => jest.useRealTimers());
  const fakeRes = () => Object.assign(new EventEmitter(), { headers: {} as Record<string, string>, written: [] as string[], writableEnded: false, setHeader(k: string, v: string) { this.headers[k] = v; }, flushHeaders: jest.fn(), write(c: string) { this.written.push(c); return true; }, end() { this.writableEnded = true; } });

  it('sends ready, forwards only this user\'s updates and closes after 20 s', () => {
    jest.useFakeTimers();
    const updates = new Subject<string>();
    const c = new NotificationsController({} as never, { updates } as never);
    const res = fakeRes();
    c.streamUpdates({ id: 'me' } as never, {} as never, res as never);
    expect(res.headers['Content-Type']).toBe('text/event-stream');
    expect(res.headers['Cache-Control']).toContain('no-store');
    expect(res.headers['X-Accel-Buffering']).toBe('no');
    updates.next('someone-else');
    updates.next('me');
    expect(res.written).toEqual(['event: ready\ndata: {}\n\n', 'event: update\ndata: {}\n\n']);
    jest.advanceTimersByTime(20_000);
    expect(res.writableEnded).toBe(true);
    res.emit('close');
    expect(updates.observed).toBe(false);
  });
});

describe('NotificationStreamService', () => {
  it('forwards LISTEN payloads into the subject and releases on destroy', async () => {
    let cb: (id: string) => void = () => undefined;
    const stop = jest.fn();
    const svc = new NotificationStreamService({ listenStaffUpdates: jest.fn(async (f) => { cb = f; return stop; }) } as never);
    const seen: string[] = [];
    let completed = false;
    svc.updates.subscribe({ next: (id) => seen.push(id), complete: () => { completed = true; } });
    await svc.onModuleInit();
    cb('u1');
    svc.onModuleDestroy();
    expect(seen).toEqual(['u1']);
    expect(stop).toHaveBeenCalled();
    expect(completed).toBe(true);
  });
  it('retries with backoff when unavailable or lost, and stops on destroy (M-1)', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      let lost: () => void = () => undefined;
      const up = async (_f: unknown, onLost: () => void) => { lost = onLost; return jest.fn(); };
      const listen = jest.fn(up).mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'));
      const svc = new NotificationStreamService({ listenStaffUpdates: listen } as never);
      await expect(svc.onModuleInit()).resolves.toBeUndefined();
      expect(listen).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1000);
      expect(listen).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1999);
      expect(listen).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(listen).toHaveBeenCalledTimes(3); // connected, delay reset
      lost();
      await jest.advanceTimersByTimeAsync(1000);
      expect(listen).toHaveBeenCalledTimes(4);
      lost();
      svc.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(60_000);
      expect(listen).toHaveBeenCalledTimes(4);
    } finally { warn.mockRestore(); jest.useRealTimers(); }
  });
});

describe('TransactionsController wiring', () => {
  const mk = () => {
    const lifecycle = { run: jest.fn(async () => ({ id: 't' })), available: jest.fn(async () => ['receive']), assignees: jest.fn(async () => []) };
    const receipts = { change: jest.fn(async () => ({ transaction: { id: 't' }, receipt: null })) };
    const c = new TransactionsController({} as never, {} as never, {} as never, lifecycle as never, {} as never, receipts as never);
    return { c, lifecycle, receipts };
  };
  const handlers: Record<Action, keyof TransactionsController> = { receive: 'receive', assign: 'assign', redirect: 'redirect', 'finish-and-transfer': 'finishAndTransfer', return: 'returnToWindow', 'wait-citizen': 'waitCitizen', resume: 'resume', close: 'close', reject: 'reject', cancel: 'cancel', reopen: 'reopen', notes: 'addNote' };

  it.each(Object.entries(handlers))('%s delegates to lifecycle.run and wraps the result', async (action, method) => {
    const { c, lifecycle } = mk();
    const dto = { expectedLastEventAt: 'v' };
    const res = await (c[method] as (...a: unknown[]) => Promise<unknown>)({ id: 'me' }, 't', dto);
    expect(lifecycle.run).toHaveBeenCalledWith({ id: 'me' }, 't', action, dto);
    expect(res).toEqual({ data: { id: 't' }, message: expect.stringMatching(/[\u0600-\u06FF]/) });
  });

  it.each(Object.entries(handlers))('%s route requires exactly the lifecycle permission', (action, method) => {
    expect(Reflect.getMetadata(ACCESS, TransactionsController.prototype[method])).toEqual({ kind: 'permission', code: actionPermissions[action as Action] });
  });

  it('revoke returns only the transaction; reissue returns transaction + receipt', async () => {
    const { c, receipts } = mk();
    expect(await c.revoke({ id: 'me' } as never, 't', { expectedLastEventAt: 'v', reason: 'r' })).toEqual({ data: { id: 't' }, message: expect.any(String) });
    expect(receipts.change).toHaveBeenLastCalledWith({ id: 'me' }, 't', expect.anything(), false);
    expect((await c.reissue({ id: 'me' } as never, 't', { expectedLastEventAt: 'v' })).data).toEqual({ transaction: { id: 't' }, receipt: null });
    expect(receipts.change).toHaveBeenLastCalledWith({ id: 'me' }, 't', expect.anything(), true);
  });
});

describe('API contract consistency', () => {
  it('mounted routes match openapi.v1.json (static audit script)', () => {
    const out = JSON.parse(execFileSync(process.execPath, ['scripts/audit-contract-routes.mjs'], { encoding: 'utf8' }));
    expect(out).toMatchObject({ version: '1.0.0-draft.26', registeredModules: 19, registeredControllers: 21, actualRoutes: 102, contractOperations: 102, issues: [] });
  });
  it('lifecycle permissions in code equal the contract x-permission', () => {
    const paths = spec.paths as Record<string, Record<string, { 'x-permission'?: string }>>;
    for (const [action, permission] of Object.entries(actionPermissions)) expect({ action, permission: paths[`/transactions/{id}/${action}`].post['x-permission'] }).toEqual({ action, permission });
  });
  it('every staff operation documents the optional X-Masar-Session-User header', () => {
    const ops = Object.values(spec.paths as Record<string, Record<string, { security?: { staffSession?: unknown }[]; parameters?: { name: string; in: string; required?: boolean }[] }>>).flatMap((m) => Object.values(m));
    const staff = ops.filter((o) => o.security?.some((s) => s.staffSession));
    expect(staff.every((o) => o.parameters?.some((p) => p.name === 'X-Masar-Session-User' && p.in === 'header' && !p.required))).toBe(true);
  });
});
