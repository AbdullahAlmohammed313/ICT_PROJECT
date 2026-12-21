import { ForbiddenException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { requireAll } from '../../../src/common/auth/admin-transaction';
import type { Grant, StaffPrincipal } from '../../../src/common/auth/principal';
import { canViewCitizenPrivate, scopeFor, transactionCurrentScope, transactionReadScope } from '../../../src/common/auth/scope';
import { reportVisitScope } from '../../../src/modules/transactions/transaction-report-scope';
import { transactionTimeExpressions } from '../../../src/modules/transactions/transaction-time-sql';

const dialect = new PgDialect();
const render = (s: SQL) => dialect.sqlToQuery(s);
const actor = (permissions: Grant[], over: Partial<StaffPrincipal> = {}): StaffPrincipal => ({ id: 'user-1', name: 'n', username: 'u', roleCode: 'R', departmentId: 'dept-1', directorateId: 'dir-1', permissions, ...over });
const view = (scope: Grant['scope']) => actor([{ code: 'transaction.view', scope }]);

describe('scopeFor / requireAll / canViewCitizenPrivate', () => {
  it('returns the grant scope or throws 403', () => {
    expect(scopeFor(view('DEPARTMENT'), 'transaction.view')).toBe('DEPARTMENT');
    expect(() => scopeFor(view('ALL'), 'user.manage')).toThrow(ForbiddenException);
  });
  it('requireAll accepts only scope ALL', () => {
    expect(() => requireAll(actor([{ code: 'user.manage', scope: 'ALL' }]), 'user.manage')).not.toThrow();
    expect(() => requireAll(actor([{ code: 'user.manage', scope: 'DEPARTMENT' }]), 'user.manage')).toThrow(ForbiddenException);
    expect(() => requireAll(actor([]), 'user.manage')).toThrow(ForbiddenException);
  });
  it('private citizen data needs citizen.view_full ALL', () => {
    expect(canViewCitizenPrivate(actor([{ code: 'citizen.view_full', scope: 'ALL' }]))).toBe(true);
    expect(canViewCitizenPrivate(actor([{ code: 'citizen.view_full', scope: 'DEPARTMENT' }]))).toBe(false);
    expect(canViewCitizenPrivate(actor([{ code: 'citizen.manage', scope: 'ALL' }]))).toBe(false);
  });
});

describe('transactionReadScope (history-aware)', () => {
  it('ALL is unrestricted', () => expect(render(transactionReadScope(view('ALL'))).sql).toBe('true'));
  it('OWN covers holder, creator and any past assignment', () => {
    const q = render(transactionReadScope(view('OWN')));
    expect(q.sql).toContain('"transactions"."current_user_id"');
    expect(q.sql).toContain('"transactions"."created_by"');
    expect(q.sql).toContain('"assignments"');
    expect(q.params.filter((p) => p === 'user-1')).toHaveLength(3);
  });
  it('DEPARTMENT covers current department and past visits; missing placement denies', () => {
    const q = render(transactionReadScope(view('DEPARTMENT')));
    expect(q.sql).toContain('"department_visits"');
    expect(q.params).toEqual(['dept-1', 'dept-1']);
    expect(render(transactionReadScope(actor([{ code: 'transaction.view', scope: 'DEPARTMENT' }], { departmentId: null }))).sql).toBe('false');
  });
  it('DIRECTORATE joins visits to departments of the directorate', () => {
    const q = render(transactionReadScope(view('DIRECTORATE')));
    expect(q.sql).toMatch(/department_visits.*join.*departments/s);
    expect(q.params).toEqual(['dir-1']);
    expect(render(transactionReadScope(actor([{ code: 'transaction.view', scope: 'DIRECTORATE' }], { directorateId: null }))).sql).toBe('false');
  });
  it('uses the permission passed in (e.g. report.view) and denies without it', () => {
    expect(render(transactionReadScope(actor([{ code: 'report.view', scope: 'ALL' }]), 'report.view')).sql).toBe('true');
    expect(() => transactionReadScope(actor([]))).toThrow(ForbiddenException);
  });
});

describe('transactionCurrentScope (write side, current holder only)', () => {
  const grant = (scope: Grant['scope'], over: Partial<StaffPrincipal> = {}) => actor([{ code: 'communication.log', scope }], over);
  it('OWN = current holder', () => {
    const q = render(transactionCurrentScope(grant('OWN'), 'communication.log'));
    expect(q.sql).toBe('"transactions"."current_user_id" = $1');
    expect(q.params).toEqual(['user-1']);
  });
  it('DEPARTMENT = current department only (no history)', () => {
    const q = render(transactionCurrentScope(grant('DEPARTMENT'), 'communication.log'));
    expect(q.sql).toBe('"transactions"."current_department_id" = $1');
    expect(q.sql).not.toContain('department_visits');
  });
  it('DIRECTORATE = current department inside the directorate; missing placement denies', () => {
    expect(render(transactionCurrentScope(grant('DIRECTORATE'), 'communication.log')).sql).toContain('"departments"."directorate_id"');
    expect(render(transactionCurrentScope(grant('DIRECTORATE', { directorateId: null }), 'communication.log')).sql).toBe('false');
    expect(render(transactionCurrentScope(grant('DEPARTMENT', { departmentId: null }), 'communication.log')).sql).toBe('false');
    expect(render(transactionCurrentScope(grant('ALL'), 'communication.log')).sql).toBe('true');
  });
});

describe('reportVisitScope', () => {
  const s = (scope: Grant['scope'], over: Partial<StaffPrincipal> = {}) => render(reportVisitScope(actor([{ code: 'report.view', scope }], over), 'report.view', sql`v.id`, sql`v.department_id`));
  it('scopes the individual visit', () => {
    expect(s('ALL').sql).toBe('true');
    expect(s('DEPARTMENT')).toMatchObject({ sql: 'v.department_id=$1::uuid', params: ['dept-1'] });
    expect(s('DIRECTORATE').sql).toContain('scoped_department.directorate_id=$1::uuid');
    expect(s('OWN').sql).toContain('scoped_assignment.user_id=$1::uuid');
    expect(s('DEPARTMENT', { departmentId: null }).sql).toBe('false');
    expect(s('DIRECTORATE', { directorateId: null }).sql).toBe('false');
  });
});

describe('transactionTimeExpressions', () => {
  it('builds the four clocks around one as-of instant and excludes waiting/external/closed periods', () => {
    const asOf = new Date('2026-12-19T10:00:00.000Z');
    const t = transactionTimeExpressions(asOf);
    expect(Object.keys(t)).toEqual(['totalElapsedSeconds', 'citizenWaitSeconds', 'externalSeconds', 'administrativeSeconds']);
    const admin = render(t.administrativeSeconds);
    expect(admin.params).toContain(asOf.toISOString());
    expect(admin.sql).toContain(`'WAITING_CITIZEN'`);
    expect(admin.sql).toContain(`'AT_EXTERNAL'`);
    expect(admin.sql).toContain(`('COMPLETED','REJECTED','CANCELLED')`);
    expect(render(t.citizenWaitSeconds).sql).not.toContain(`'AT_EXTERNAL'`);
  });
  it('requires a Date (a string as-of crashes — the root cause of defect D-1)', () => {
    expect(() => transactionTimeExpressions('2026-12-19 10:00:00+00' as unknown as Date)).toThrow(/toISOString/);
  });
});
