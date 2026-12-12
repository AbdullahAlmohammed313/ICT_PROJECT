import { HttpException } from '@nestjs/common';
import { domainErrors } from './error-catalog.js';
export type DomainErrorCode = keyof typeof domainErrors;
export class ApiException extends HttpException {
  constructor(readonly code: DomainErrorCode) {
    super(domainErrors[code].message, domainErrors[code].status);
  }
}
