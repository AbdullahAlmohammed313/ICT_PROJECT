import { randomUUID } from 'node:crypto';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { errorCatalog, domainErrors } from './error-catalog.js';
import { ApiException } from './api-exception.js';
import { RequestValidationException } from './validation-exception.js';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const requestId = randomUUID();
    if (status >= 500) this.logger.error('HTTP request failed (status ' + status + ', requestId ' + requestId + ')');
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
}
