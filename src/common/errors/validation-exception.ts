import { HttpException, type ValidationError } from '@nestjs/common';
export type FieldError = { field: string; message: string };
const messages: Record<string, string> = { isNotEmpty: 'هذا الحقل مطلوب.', isDefined: 'هذا الحقل مطلوب.', isString: 'يجب إدخال قيمة نصية.', isUUID: 'المعرّف غير صالح.', isInt: 'يجب إدخال عدد صحيح.', isNumber: 'يجب إدخال رقم صالح.', isBoolean: 'القيمة غير صالحة.', isEmail: 'البريد الإلكتروني غير صالح.', minLength: 'القيمة أقصر من الحد المسموح.', maxLength: 'القيمة أطول من الحد المسموح.', matches: 'صيغة الحقل غير صحيحة.', isEnum: 'القيمة المحددة غير مسموحة.', isIn: 'القيمة المحددة غير مسموحة.', min: 'القيمة أقل من الحد المسموح.', max: 'القيمة أعلى من الحد المسموح.', isArray: 'يجب إرسال قائمة صالحة.' };
export class RequestValidationException extends HttpException {
  constructor(readonly fieldErrors: FieldError[]) { super('يرجى تصحيح الحقول المطلوبة.', 422); }
}
export function validationException(errors: ValidationError[]): RequestValidationException {
  const fields: FieldError[] = [];
  function walk(items: ValidationError[], prefix = ''): void {
    for (const item of items) {
      if (fields.length >= 50) return;
      const constraints = Object.keys(item.constraints ?? {});
      // Never expose unknown property names or rejected values supplied by a caller.
      if (constraints.includes('whitelistValidation') || !/^(?:[a-zA-Z_][a-zA-Z0-9_]*|[0-9]+)$/.test(item.property)) {
        fields.push({ field: '_form', message: 'يحتوي الطلب على حقل غير مسموح.' });
        continue;
      }
      const field = prefix ? prefix + '.' + item.property : item.property;
      if (constraints.length) fields.push({ field, message: messages[constraints[0]] ?? 'قيمة الحقل غير صالحة.' });
      if (item.children?.length) walk(item.children, field);
    }
  }
  walk(errors); return new RequestValidationException(fields);
}
/** For `ParseArrayPipe`, whose factory receives a plain message when the body is not an array. */
export function arrayValidationException(error: ValidationError[] | string): RequestValidationException {
  return Array.isArray(error) ? validationException(error) : new RequestValidationException([{ field: '_form', message: messages.isArray }]);
}
