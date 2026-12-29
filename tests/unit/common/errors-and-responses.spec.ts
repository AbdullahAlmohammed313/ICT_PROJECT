import { ArgumentsHost, BadRequestException, HttpException, Logger, NotFoundException } from '@nestjs/common';
import { ValidationError } from 'class-validator';
import { ApiException } from '../../../src/common/errors/api-exception';
import { databaseConflict } from '../../../src/common/errors/database-conflict';
import { domainErrors, errorCatalog } from '../../../src/common/errors/error-catalog';
import { HttpExceptionFilter } from '../../../src/common/errors/http-exception.filter';
import { RequestValidationException, arrayValidationException, validationException } from '../../../src/common/errors/validation-exception';
import { paginated, success } from '../../../src/common/http/api-response';

describe('error catalog', () => {
  it('every domain error has an HTTP status that exists in the generic catalog and an Arabic message', () => {
    for (const [code, e] of Object.entries(domainErrors)) {
      expect({ code, known: errorCatalog[e.status] !== undefined }).toEqual({ code, known: true });
      expect(e.message).toMatch(/[\u0600-\u06FF]/);
    }
    expect(Object.keys(domainErrors)).toHaveLength(46);
  });
  it('ApiException carries code, status and message', () => {
    const e = new ApiException('STALE_TRANSACTION');
    expect(e.code).toBe('STALE_TRANSACTION');
    expect(e.getStatus()).toBe(409);
    expect(e.message).toBe(domainErrors.STALE_TRANSACTION.message);
  });
});

describe('databaseConflict', () => {
  it.each([
    [{ code: '23505' }, 'DUPLICATE_RECORD'],
    [{ cause: { code: '23505' } }, 'DUPLICATE_RECORD'],
    [{ code: '23503' }, 'RELATED_RECORD_CONFLICT'],
    [{ code: '23001' }, 'RELATED_RECORD_CONFLICT'],
    [{ cause: { code: '23514' } }, 'RELATED_RECORD_CONFLICT'],
  ])('maps %j to %s', (err, code) => {
    expect(() => databaseConflict(err)).toThrow(expect.objectContaining({ code }));
  });
  it('re-throws anything else unchanged', () => {
    const e = new Error('boom');
    expect(() => databaseConflict(e)).toThrow(e);
    expect(() => databaseConflict(undefined)).toThrow();
    const http = new NotFoundException();
    expect(() => databaseConflict(http)).toThrow(http);
  });
});

describe('validationException', () => {
  const err = (property: string, constraints?: Record<string, string>, children: ValidationError[] = []) => Object.assign(new ValidationError(), { property, constraints, children });
  it('maps constraints to Arabic messages, recurses into children and hides unknown properties', () => {
    const ex = validationException([
      err('subject', { isNotEmpty: 'x' }),
      err('permissions', undefined, [err('0', undefined, [err('scope', { isIn: 'x' })])]),
      err('isAdmin', { whitelistValidation: 'property should not exist' }),
      err('weird key!', { isString: 'x' }),
      err('custom', { someNewRule: 'x' }),
    ]);
    expect(ex).toBeInstanceOf(RequestValidationException);
    expect(ex.getStatus()).toBe(422);
    expect(ex.fieldErrors).toEqual([
      { field: 'subject', message: 'هذا الحقل مطلوب.' },
      { field: 'permissions.0.scope', message: 'القيمة المحددة غير مسموحة.' },
      { field: '_form', message: 'يحتوي الطلب على حقل غير مسموح.' },
      { field: '_form', message: 'يحتوي الطلب على حقل غير مسموح.' },
      { field: 'custom', message: 'قيمة الحقل غير صالحة.' },
    ]);
  });
  it('array bodies get the same shape (L-7)', () => {
    expect(arrayValidationException('Validation failed (parsable array expected)').fieldErrors).toEqual([{ field: '_form', message: 'يجب إرسال قائمة صالحة.' }]);
    expect(arrayValidationException([err('sortOrder', { isInt: 'x' })]).fieldErrors).toEqual([{ field: 'sortOrder', message: 'يجب إدخال عدد صحيح.' }]);
  });
  it('caps the list at 50 entries', () => {
    expect(validationException(Array.from({ length: 80 }, (_v, i) => err('f' + i, { isInt: 'x' }))).fieldErrors).toHaveLength(50);
  });
});

describe('HttpExceptionFilter', () => {
  const setup = (headersSent = false) => {
    const adapter = { isHeadersSent: jest.fn(() => headersSent), setHeader: jest.fn(), reply: jest.fn(), end: jest.fn() };
    const filter = new HttpExceptionFilter({ httpAdapter: adapter } as never);
    const res = {};
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url: '/citizens/123?search=secret', route: { path: '/citizens/:id' } }) }) } as unknown as ArgumentsHost;
    return { adapter, filter, host, res };
  };
  const body = (adapter: ReturnType<typeof setup>['adapter']) => adapter.reply.mock.calls[0][1];

  it('renders domain errors with their code and sets safety headers', () => {
    const { adapter, filter, host } = setup();
    filter.catch(new ApiException('DAILY_LIMIT_REACHED'), host);
    expect(adapter.reply.mock.calls[0][2]).toBe(409);
    expect(body(adapter)).toEqual({ statusCode: 409, code: 'DAILY_LIMIT_REACHED', message: domainErrors.DAILY_LIMIT_REACHED.message, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(adapter.setHeader).toHaveBeenCalledWith(expect.anything(), 'Cache-Control', 'no-store');
    expect(adapter.setHeader).toHaveBeenCalledWith(expect.anything(), 'X-Request-Id', body(adapter).requestId);
  });
  it('maps framework exceptions to the generic catalog without leaking their message', () => {
    const { adapter, filter, host } = setup();
    filter.catch(new BadRequestException('Unexpected token } in JSON at position 3'), host);
    expect(body(adapter)).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
    expect(JSON.stringify(body(adapter))).not.toContain('Unexpected');
  });
  it('unknown statuses use HTTP_ERROR; unknown 5xx use INTERNAL_ERROR', () => {
    const a = setup(); a.filter.catch(new HttpException('teapot', 418), a.host);
    expect(body(a.adapter)).toMatchObject({ statusCode: 418, code: 'HTTP_ERROR' });
    const b = setup(); b.filter.catch(new HttpException('bad gateway', 502), b.host);
    expect(body(b.adapter)).toMatchObject({ statusCode: 502, code: 'INTERNAL_ERROR' });
  });
  it('logs type, SQLSTATE, route template and frames of a 5xx, never messages or URLs (M-8)', () => {
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { filter, host } = setup();
    class QueryError extends Error {}
    const cause = Object.assign(new Error('Key (national_id)=(01234567890) exists\n    at secret line'), { code: '23505' });
    filter.catch(new QueryError('Failed query: insert params: 01234567890', { cause }), host);
    const [message, stack] = spy.mock.calls[0] as [string, string];
    expect(message).toMatch(/status 500, requestId [0-9a-f-]{36}, GET \/citizens\/:id, QueryError, cause Error 23505\)$/);
    expect(stack).toMatch(/^\s+at /);
    expect(message + stack).not.toMatch(/01234567890|national_id|secret/);
    spy.mockRestore();
  });
  it('non-HTTP errors become 500 and are logged without details', () => {
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { adapter, filter, host } = setup();
    filter.catch(new Error('password=secret db failure'), host);
    expect(body(adapter)).toMatchObject({ statusCode: 500, code: 'INTERNAL_ERROR' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).not.toContain('secret');
    spy.mockRestore();
  });
  it('includes fieldErrors for validation failures', () => {
    const { adapter, filter, host } = setup();
    filter.catch(new RequestValidationException([{ field: 'x', message: 'm' }]), host);
    expect(body(adapter)).toMatchObject({ statusCode: 422, code: 'VALIDATION_ERROR', fieldErrors: [{ field: 'x', message: 'm' }] });
  });
  it('only ends the response when headers were already sent (e.g. SSE)', () => {
    const { adapter, filter, host } = setup(true);
    filter.catch(new Error('late'), host);
    expect(adapter.end).toHaveBeenCalled();
    expect(adapter.reply).not.toHaveBeenCalled();
  });
});

describe('response envelope helpers', () => {
  it('success wraps data with a default Arabic message', () => {
    expect(success({ a: 1 })).toEqual({ data: { a: 1 }, message: 'تم تنفيذ الطلب بنجاح.' });
    expect(success(null, 'm')).toEqual({ data: null, message: 'm' });
  });
  it('paginated computes totalPages (0 when empty, ceil otherwise)', () => {
    expect(paginated([], 1, 20, 0).pagination).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0 });
    expect(paginated([1], 3, 20, 41).pagination.totalPages).toBe(3);
    expect(paginated([1], 1, 20, 40).pagination.totalPages).toBe(2);
  });
});
