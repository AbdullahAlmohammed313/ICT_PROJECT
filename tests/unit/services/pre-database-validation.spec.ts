import 'reflect-metadata';
/**
 * Service branches that must reject a request BEFORE any database access.
 * The database stub throws if it is touched, proving the order of checks.
 */
import { ForbiddenException } from '@nestjs/common';
import { RequestValidationException } from '../../../src/common/errors/validation-exception';
import type { Grant, StaffPrincipal } from '../../../src/common/auth/principal';
import { ReportsService } from '../../../src/modules/reports/reports.service';
import { SettingsService } from '../../../src/modules/settings/settings.service';
import { TransactionReadService } from '../../../src/modules/transactions/transaction-read.service';
import { AccountStatusService } from '../../../src/modules/users/account-status.service';
import { UsersService } from '../../../src/modules/users/users.service';
import { RequirementsService } from '../../../src/modules/transaction-types/requirements.service';
import { PublicTrackingService } from '../../../src/modules/public-tracking/public-tracking.service';
import { CitizensService } from '../../../src/modules/citizens/citizens.service';
import { AuditService } from '../../../src/modules/audit/audit.service';
import { StaffAuthService } from '../../../src/modules/auth/auth.service';
import { TransactionOptionsService } from '../../../src/modules/transactions/transaction-options.service';
import type { ReportQueryDto } from '../../../src/modules/reports/dto/report-query.dto';

const untouchable = { get db() { throw new Error('database must not be touched'); } } as never;
const actor = (permissions: Grant[]): StaffPrincipal => ({ id: 'me', name: 'n', username: 'u', roleCode: 'R', departmentId: null, directorateId: null, permissions });
const ALL = (code: string): Grant => ({ code, scope: 'ALL' });
const code = (fn: () => Promise<unknown>) => fn().then(() => 'resolved', (e: { code?: string; constructor: { name: string } }) => e.code ?? e.constructor.name);

describe('ReportsService filter combinations', () => {
  const svc = new ReportsService(untouchable);
  const run = (q: Partial<ReportQueryDto>) => code(() => svc.list(actor([ALL('report.view')]), { page: 1, pageSize: 20, ...q } as ReportQueryDto));
  it.each([
    [{ kind: 'incoming', overdueClock: 'admin' }],
    [{ kind: 'incoming', overdueState: 'open' }],
    [{ kind: 'types', entityId: 'x' }],
    [{ kind: 'incoming', transactionId: 'x' }],
    [{ kind: 'employee-detail' }],
    [{ kind: 'department-detail' }],
    [{ kind: 'movement' }],
    [{ kind: 'movement', trackingNo: '   ' }],
  ])('%j → REPORT_FILTER_INVALID', async (q) => {
    expect(await run(q as Partial<ReportQueryDto>)).toBe('REPORT_FILTER_INVALID');
  });
});

describe('SettingsService.update', () => {
  const svc = new SettingsService(untouchable);
  const a = actor([ALL('settings.manage')]);
  it('rejects unknown keys and out-of-range values before locking', async () => {
    expect(await code(() => svc.update(a, 'uploads.max', { value: 1 }))).toBe('SETTING_NOT_FOUND');
    expect(await code(() => svc.update(a, 'access_token.tracking_ttl_days', { value: 3651 }))).toBe('SETTING_VALUE_INVALID');
    expect(await code(() => svc.update(a, 'daily_limit.per_owner', { value: 2.5 }))).toBe('SETTING_VALUE_INVALID');
    expect(await code(() => svc.update(a, 'daily_limit.per_owner', { value: 0 }))).toBe('SETTING_VALUE_INVALID');
  });
});

describe('TransactionReadService.list date filters', () => {
  const svc = new TransactionReadService(untouchable);
  const a = actor([ALL('transaction.view')]);
  it.each([
    [{ createdFrom: '2026-12-01T00:00:00' }],
    [{ createdTo: '2026-12-01T00:00:00.000' }],
    [{ createdFrom: '2026-12-02T00:00:00Z', createdTo: '2026-12-01T00:00:00Z' }],
    [{ createdFrom: '2026-12-01T00:00:00Z', createdTo: '2026-12-01T00:00:00Z' }],
  ])('%j → 422', async (q) => {
    await expect(svc.list(a, { page: 1, pageSize: 20, sort: '-createdAt', ...q } as never)).rejects.toBeInstanceOf(RequestValidationException);
  });
});

describe('account administration guards', () => {
  it('AccountStatusService: ALL scope, no self-disable, reason required', async () => {
    const svc = new AccountStatusService(untouchable);
    await expect(svc.setDisabled(actor([{ code: 'user.manage', scope: 'DEPARTMENT' }]), 'x', true, 'r')).rejects.toBeInstanceOf(ForbiddenException);
    expect(await code(() => svc.setDisabled(actor([ALL('user.manage')]), 'me', true, 'r'))).toBe('CANNOT_DISABLE_SELF');
    expect(await code(() => svc.setDisabled(actor([ALL('user.manage')]), 'other', true, '   '))).toBe('REASON_REQUIRED');
  });
  it('UsersService: create/reset need ALL; no self reset', async () => {
    const svc = new UsersService(untouchable);
    await expect(svc.create(actor([]), {} as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.resetPassword(actor([ALL('user.manage')]), 'me', 'Long-Password-1')).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('RequirementsService: duplicate or >100 requirements are invalid', async () => {
    const svc = new RequirementsService(untouchable);
    const item = { documentTypeId: 'd', isMandatory: true, notes: null, sortOrder: 0 };
    expect(await code(() => svc.replace(actor([ALL('type.manage')]), 't', [item, item]))).toBe('INVALID_REQUIREMENTS');
    expect(await code(() => svc.replace(actor([ALL('type.manage')]), 't', Array.from({ length: 101 }, (_v, i) => ({ ...item, documentTypeId: 'd' + i }))))).toBe('INVALID_REQUIREMENTS');
  });
});

describe('citizen, audit, tracking, auth and options guards', () => {
  it('CitizensService.create requires full private access and a non-empty normalized name', async () => {
    const svc = new CitizensService(untouchable);
    await expect(svc.create(actor([ALL('citizen.manage')]), { fullName: 'x', nationalId: '1', phone: '1' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.create(actor([ALL('citizen.manage'), ALL('citizen.view_full')]), { fullName: 'ــ', nationalId: '1', phone: '1' })).rejects.toBeInstanceOf(RequestValidationException);
    await expect(svc.update(actor([ALL('citizen.manage')]), 'id', {})).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('AuditService.list rejects an inverted window', async () => {
    const svc = new AuditService(untouchable);
    expect(await code(() => svc.list(actor([ALL('audit.view')]), { page: 1, pageSize: 20, from: '2026-12-02', to: '2026-12-01' }))).toBe('AUDIT_FILTER_INVALID');
  });
  it('PublicTrackingService rejects tokens that are not canonical 32-byte base64url', async () => {
    const svc = new PublicTrackingService(untouchable);
    for (const t of ['A'.repeat(42) + 'B', 'A'.repeat(10), 'A'.repeat(44)]) expect(await code(() => svc.track(t))).toBe('TRACKING_LINK_INVALID');
  });
  it('StaffAuthService.authenticate requires a cookie header', async () => {
    const svc = new StaffAuthService({} as never, {} as never, {} as never, untouchable);
    expect(await code(() => svc.authenticate({ headers: {} } as never, {} as never))).toBe('SESSION_EXPIRED');
  });
  it('TransactionOptionsService catalog options need create/view/report', async () => {
    const svc = new TransactionOptionsService(untouchable);
    await expect(svc.types(actor([ALL('audit.view')]), { page: 1, pageSize: 20 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.departments(actor([]), { page: 1, pageSize: 20 })).rejects.toBeInstanceOf(ForbiddenException);
  });
});
