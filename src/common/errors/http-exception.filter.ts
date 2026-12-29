import { randomUUID } from 'node:crypto';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { errorCatalog, domainErrors } from './error-catalog.js';
import { ApiException } from './api-exception.js';
import { RequestValidationException } from './validation-exception.js';

function describe(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const code = (error as { code?: unknown }).code;
  return error.constructor.name + (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? ' ' + code : '');
}
function frames(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  const lines = error.stack.replace(error.message, () => '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 15);
  return lines.length ? lines.join('\n') : undefined;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const requestId = randomUUID();
    if (status >= 500) this.logFailure(exception, host, status, requestId);
    const [code, message] = errorCatalog[status] ?? (status >= 500 ? errorCatalog[500] : ['HTTP_ERROR', 'تعذّر تنفيذ الطلب.']);
    const safe = exception instanceof ApiException ? { code: exception.code, message: domainErrors[exception.code].message } : { code, message };
    const fieldErrors = exception instanceof RequestValidationException ? { fieldErrors: exception.fieldErrors } : {};
    const response = host.switchToHttp().getResponse();
    const adapter = this.adapterHost.httpAdapter;
    if (adapter.isHeadersSent(response)) { adapter.end(response); return; }
    adapter.setHeader(response, 'X-Request-Id', requestId);
    adapter.setHeader(response, 'Cache-Control', 'no-store');
    adapter.reply(response, { statusCode: status, ...safe, requestId, ...fieldErrors }, status);
  }

  /** Log types, SQLSTATE/system codes, the route template and stack frames. Messages can hold SQL parameters or personal data, so they are never logged. */
  private logFailure(exception: unknown, host: ArgumentsHost, status: number, requestId: string): void {
    const request = host.switchToHttp().getRequest<{ method?: string; route?: { path?: unknown } }>();
    const route = typeof request.route?.path === 'string' ? request.route.path : 'unmatched';
    const cause = exception instanceof Error ? exception.cause : undefined;
    const summary = [describe(exception), ...(cause === undefined ? [] : ['cause ' + describe(cause)])].join(', ');
    // Deliberate HTTP errors (e.g. 503 from the health check) need no stack.
    const stack = exception instanceof HttpException ? undefined : frames(cause) ?? frames(exception);
    this.logger.error('HTTP request failed (status ' + status + ', requestId ' + requestId + ', ' + (request.method ?? '-') + ' ' + route + ', ' + summary + ')', stack);
  }
}
