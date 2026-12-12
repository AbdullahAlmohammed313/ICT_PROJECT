export type ApiSuccess<T> = { data: T; message: string };
export type Pagination = { page: number; pageSize: number; total: number; totalPages: number };
export type ApiPage<T> = ApiSuccess<T[]> & { pagination: Pagination };
export function success<T>(data: T, message = 'تم تنفيذ الطلب بنجاح.'): ApiSuccess<T> { return { data, message }; }
export function paginated<T>(data: T[], page: number, pageSize: number, total: number): ApiPage<T> {
  return { data, message: 'تم جلب البيانات بنجاح.', pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}
