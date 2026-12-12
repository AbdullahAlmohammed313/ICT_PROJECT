import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

const publicErrors: Partial<Record<number, { code: string; message: string }>> = {
  400: { code: 'BAD_REQUEST', message: 'Invalid request' },
  401: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
  403: { code: 'FORBIDDEN', message: 'Access denied' },
  404: { code: 'NOT_FOUND', message: 'Resource not found' },
  409: { code: 'CONFLICT', message: 'Request conflicts with current state' },
  422: { code: 'VALIDATION_ERROR', message: 'Request validation failed' },
  429: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests' },
  503: { code: 'UNAVAILABLE', message: 'Service temporarily unavailable' },
};

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) this.logger.error('HTTP request failed (status ' + status + ')');
    const body = publicErrors[status] ?? { code: status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR', message: status >= 500 ? 'An internal error occurred' : 'Request failed' };
    this.adapterHost.httpAdapter.reply(host.switchToHttp().getResponse(), { statusCode: status, ...body }, status);
  }
}
