import 'reflect-metadata';
/** DTO validation exactly as the global ValidationPipe applies it (transform + whitelist + forbidNonWhitelisted). */
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { validateSync } from 'class-validator';
import { LoginDto } from '../../../src/modules/auth/dto/login.dto';
import { ChangePasswordDto } from '../../../src/modules/auth/dto/change-password.dto';
import { CreateCitizenDto, UpdateCitizenDto } from '../../../src/modules/citizens/dto/citizen.dto';
import { PageQueryDto } from '../../../src/common/http/page-query.dto';
import { CreateTransactionDto } from '../../../src/modules/transactions/dto/create-transaction.dto';
import { CommandDto, RedirectCommandDto, ReasonCommandDto, NoteCommandDto, ReopenCommandDto, TransferCommandDto } from '../../../src/modules/transactions/dto/transaction-command.dto';
import { TransactionQueryDto } from '../../../src/modules/transactions/dto/transaction-query.dto';
import { ReportQueryDto } from '../../../src/modules/reports/dto/report-query.dto';
import { CreateDocumentTypeDto } from '../../../src/modules/documents/dto/document-type.dto';
import { RequirementDto } from '../../../src/modules/transaction-types/dto/requirement.dto';
import { TrackingDto } from '../../../src/modules/public-tracking/dto/tracking.dto';
import { CreateRoleDto } from '../../../src/modules/rbac/dto/role.dto';
import { CreateUserDto, UpdateUserDto } from '../../../src/modules/users/dto/user.dto';
import { NotificationQueryDto } from '../../../src/modules/notifications/dto/notification-query.dto';
import { DashboardQueryDto } from '../../../src/modules/dashboard/dto/dashboard-query.dto';
import { UpdateSettingDto } from '../../../src/modules/settings/dto/update-setting.dto';
import { CreateCommunicationDto } from '../../../src/modules/communications/dto/create-communication.dto';
import { SendExternalDto, ExternalEntityInputDto } from '../../../src/modules/external/dto/external.dto';
import { AuditQueryDto } from '../../../src/modules/audit/dto/audit-query.dto';
import { CreateDepartmentDto } from '../../../src/modules/organization/dto/department.dto';
import { CreateTransactionTypeDto } from '../../../src/modules/transaction-types/dto/transaction-type.dto';

function check<T extends object>(Dto: ClassConstructor<T>, plain: object) {
  const value = plainToInstance(Dto, plain);
  const errors = validateSync(value, { whitelist: true, forbidNonWhitelisted: true });
  const props = (es: typeof errors, prefix = ''): string[] => es.flatMap((e) => [...(e.constraints ? [prefix + e.property] : []), ...props(e.children ?? [], prefix + e.property + '.')]);
  return { value, invalid: props(errors).sort() };
}
const U = '00000000-0000-4000-8000-000000000001';
const V = { expectedLastEventAt: '2026-12-19T10:00:00.123Z' };

describe('auth DTOs', () => {
  it('LoginDto: username charset/length, password length', () => {
    expect(check(LoginDto, { username: 'clerk.one', password: 'x' }).invalid).toEqual([]);
    expect(check(LoginDto, { username: 'ab', password: '' }).invalid).toEqual(['password', 'username']);
    expect(check(LoginDto, { username: 'مستخدم', password: 'x'.repeat(129) }).invalid).toEqual(['password', 'username']);
  });
  it('ChangePasswordDto: new password 12..128', () => {
    expect(check(ChangePasswordDto, { currentPassword: 'a', newPassword: 'x'.repeat(12) }).invalid).toEqual([]);
    expect(check(ChangePasswordDto, { currentPassword: '', newPassword: 'x'.repeat(11) }).invalid).toEqual(['currentPassword', 'newPassword']);
  });
});

describe('citizen DTOs', () => {
  it('normalize digits/phones before validating', () => {
    const { value, invalid } = check(CreateCitizenDto, { fullName: '  سارة  ', nationalId: ' ٠١٢٣٤٥٦٧٨٩٠ ', phone: '+963 944 111 222', whatsappPhone: '00963-955-000-111' });
    expect(invalid).toEqual([]);
    expect(value).toEqual({ fullName: 'سارة', nationalId: '01234567890', phone: '0944111222', whatsappPhone: '0955000111' });
  });
  it('rejects bad formats and allows null whatsapp', () => {
    expect(check(CreateCitizenDto, { fullName: '', nationalId: '1234567890', phone: '0712345678' }).invalid).toEqual(['fullName', 'nationalId', 'phone']);
    expect(check(CreateCitizenDto, { fullName: 'x', nationalId: '12345678901', phone: '0912345678', whatsappPhone: null }).invalid).toEqual([]);
    expect(check(UpdateCitizenDto, {}).invalid).toEqual([]);
    expect(check(UpdateCitizenDto, { nationalId: 'abc' }).invalid).toEqual(['nationalId']);
  });
});

describe('paging and query DTOs', () => {
  it('PageQueryDto coerces strings and enforces bounds/defaults', () => {
    expect(check(PageQueryDto, {}).value).toEqual({ page: 1, pageSize: 20 });
    expect(check(PageQueryDto, { page: '3', pageSize: '50' }).value).toMatchObject({ page: 3, pageSize: 50 });
    expect(check(PageQueryDto, { page: '0', pageSize: '101' }).invalid).toEqual(['page', 'pageSize']);
    expect(check(PageQueryDto, { page: '1.5' }).invalid).toEqual(['page']);
    expect(check(PageQueryDto, { search: 'x'.repeat(101) }).invalid).toEqual(['search']);
  });
  it('TransactionQueryDto defaults sort and validates enums', () => {
    expect(check(TransactionQueryDto, {}).value.sort).toBe('-createdAt');
    expect(check(TransactionQueryDto, { status: 'DONE', sort: 'subject', overdueClock: 'elapsed', userId: 'x' }).invalid).toEqual(['overdueClock', 'sort', 'status', 'userId']);
  });
  it('ReportQueryDto requires a known kind', () => {
    expect(check(ReportQueryDto, { kind: 'movement', trackingNo: 'HMS-2026-000001' }).invalid).toEqual([]);
    expect(check(ReportQueryDto, {}).invalid).toEqual(['kind']);
    expect(check(ReportQueryDto, { kind: 'overdue', overdueClock: 'wall', from: '2026-1-1' }).invalid).toEqual(['from', 'overdueClock']);
  });
  it('NotificationQueryDto parses unreadOnly strictly', () => {
    expect(check(NotificationQueryDto, { unreadOnly: 'true' }).value.unreadOnly).toBe(true);
    expect(check(NotificationQueryDto, {}).value.unreadOnly).toBe(false);
    expect(check(NotificationQueryDto, { unreadOnly: 'yes' }).invalid).toEqual(['unreadOnly']);
  });
  it('DashboardQueryDto / AuditQueryDto date formats', () => {
    expect(check(DashboardQueryDto, { from: '2026-12-01', to: '2026-12-19' }).invalid).toEqual([]);
    expect(check(DashboardQueryDto, { from: '2026-12-01T00:00:00Z' }).invalid).toEqual(['from']);
    expect(check(AuditQueryDto, { actorId: 'x', from: 'yesterday' }).invalid).toEqual(['actorId', 'from']);
  });
});

describe('transaction DTOs', () => {
  it('CreateTransactionDto trims and bounds text, optional ids may be null', () => {
    const { value, invalid } = check(CreateTransactionDto, { citizenId: U, typeId: U, subject: '  موضوع  ', submitterCitizenId: null, initialAssigneeId: null, description: null });
    expect(invalid).toEqual([]);
    expect(value.subject).toBe('موضوع');
    expect(check(CreateTransactionDto, { citizenId: U, typeId: U, subject: '   ' }).invalid).toEqual(['subject']);
    expect(check(CreateTransactionDto, { citizenId: U, typeId: U, subject: 'x', limitOverrideReason: 'x'.repeat(501), description: 'x'.repeat(5001) }).invalid).toEqual(['description', 'limitOverrideReason']);
  });
  it('version tokens must be strict ISO-8601 with an explicit offset', () => {
    for (const ok of ['2026-12-19T10:00:00Z', '2026-12-19T10:00:00.123+03:00']) expect(check(CommandDto, { expectedLastEventAt: ok }).invalid).toEqual([]);
    for (const bad of ['2026-12-19T10:00:00', '2026-12-19 10:00:00Z', '19/12/2026', '']) expect(check(CommandDto, { expectedLastEventAt: bad }).invalid).toEqual(['expectedLastEventAt']);
  });
  it('reason/note commands require non-blank text after trimming', () => {
    expect(check(ReasonCommandDto, { ...V, reason: '   ' }).invalid).toEqual(['reason']);
    expect(check(NoteCommandDto, { ...V, note: 'x'.repeat(2001) }).invalid).toEqual(['note']);
    expect(check(RedirectCommandDto, { ...V, departmentId: U }).invalid).toEqual(['note']);
    expect(check(ReopenCommandDto, { ...V, reason: 'سبب', departmentId: null }).invalid).toEqual([]);
    expect(check(TransferCommandDto, { ...V, departmentId: 'x' }).invalid).toEqual(['departmentId']);
    expect(check(CommandDto, { ...V, note: null }).invalid).toEqual([]);
  });
});

describe('administration DTOs', () => {
  it('CreateUserDto lower-cases usernames and validates role codes', () => {
    const { value, invalid } = check(CreateUserDto, { name: ' x ', username: ' Mixed.Case ', roleCode: 'DEPT_HEAD', departmentId: U, directorateId: null, password: 'x'.repeat(12) });
    expect(invalid).toEqual([]);
    expect(value).toMatchObject({ name: 'x', username: 'mixed.case' });
    expect(check(CreateUserDto, { name: 'x', username: 'a', roleCode: 'dept_head', departmentId: 'x', directorateId: null, password: 'short' }).invalid).toEqual(['departmentId', 'password', 'roleCode', 'username']);
    expect(check(UpdateUserDto, { departmentId: null }).invalid).toEqual([]);
  });
  it('CreateRoleDto validates nested grants', () => {
    const base = { code: 'AUDITOR', nameAr: 'مدقق', description: null, anchor: 'NONE', isActive: true };
    expect(check(CreateRoleDto, { ...base, permissions: [{ code: 'audit.view', scope: 'ALL' }] }).invalid).toEqual([]);
    expect(check(CreateRoleDto, { ...base, code: 'auditor', anchor: 'TEAM', permissions: [{ code: 'Audit.View', scope: 'SOME' }] }).invalid).toEqual(['anchor', 'code', 'permissions.0.code', 'permissions.0.scope']);
    expect(check(CreateRoleDto, { ...base, permissions: Array.from({ length: 101 }, () => ({ code: 'audit.view', scope: 'ALL' })) }).invalid).toEqual(['permissions']);
  });
  it('catalog DTOs bound their numeric fields', () => {
    expect(check(CreateDocumentTypeDto, { name: 'x', description: null, allowedMimeTypes: ['application/pdf'], maxSizeBytes: 1, isActive: true }).invalid).toEqual([]);
    expect(check(CreateDocumentTypeDto, { name: 'x', description: null, allowedMimeTypes: ['text/html'], maxSizeBytes: 0, isActive: 1 }).invalid).toEqual(['allowedMimeTypes', 'isActive', 'maxSizeBytes']);
    expect(check(RequirementDto, { documentTypeId: U, isMandatory: true, notes: null, sortOrder: 32768 }).invalid).toEqual(['sortOrder']);
    expect(check(CreateTransactionTypeDto, { name: 'x', description: null, targetDays: 3650, initialDepartmentId: U, isActive: true }).invalid).toEqual([]);
    expect(check(CreateDepartmentDto, { name: 'x', directorateId: U, headUserId: 'nope', isSingleWindow: false, isActive: true }).invalid).toEqual(['headUserId']);
    expect(check(UpdateSettingDto, { value: 0 }).invalid).toEqual(['value']);
    expect(check(UpdateSettingDto, { value: '5' }).invalid).toEqual(['value']);
  });
  it('external and communication DTOs', () => {
    expect(check(SendExternalDto, { ...V, externalEntityId: U, reason: 'x', referenceNo: 'x'.repeat(201) }).invalid).toEqual(['referenceNo']);
    expect(check(ExternalEntityInputDto, { name: 'x', kind: null, contactInfo: null, isActive: true }).invalid).toEqual([]);
    expect(check(CreateCommunicationDto, { channel: 'PHONE', outcome: 'REACHED' }).invalid).toEqual([]);
    expect(check(CreateCommunicationDto, { channel: 'PIGEON', outcome: 'LOST' }).invalid).toEqual(['channel', 'outcome']);
  });
});

describe('whitelisting', () => {
  it('rejects unknown properties everywhere', () => {
    expect(check(TrackingDto, { token: 'A'.repeat(43), extra: 1 }).invalid).toEqual(['extra']);
    expect(check(TrackingDto, { token: 'A'.repeat(42) + '=' }).invalid).toEqual(['token']);
  });
});
