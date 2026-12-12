export const errorCatalog: Readonly<Record<number, readonly [string, string]>> = {
  "400": [
    "BAD_REQUEST",
    "الطلب غير صالح. يرجى مراجعة البيانات المدخلة."
  ],
  "401": [
    "UNAUTHENTICATED",
    "انتهت الجلسة أو لم يتم تسجيل الدخول."
  ],
  "403": [
    "FORBIDDEN",
    "ليس لديك صلاحية لتنفيذ هذا الإجراء."
  ],
  "404": [
    "NOT_FOUND",
    "السجل المطلوب غير موجود أو غير متاح لك."
  ],
  "409": [
    "CONFLICT",
    "تغيّرت البيانات أو يوجد تعارض. يرجى تحديث الصفحة والمحاولة مجدداً."
  ],
  "413": [
    "PAYLOAD_TOO_LARGE",
    "حجم الملف أو الطلب أكبر من الحد المسموح."
  ],
  "415": [
    "UNSUPPORTED_MEDIA_TYPE",
    "نوع الملف أو المحتوى غير مدعوم."
  ],
  "422": [
    "VALIDATION_ERROR",
    "يرجى تصحيح الحقول المطلوبة."
  ],
  "429": [
    "TOO_MANY_REQUESTS",
    "تم تجاوز عدد الطلبات المسموح. يرجى المحاولة لاحقاً."
  ],
  "500": [
    "INTERNAL_ERROR",
    "حدث خطأ داخلي. يرجى المحاولة لاحقاً."
  ],
  "503": [
    "UNAVAILABLE",
    "الخدمة غير متاحة مؤقتاً. يرجى المحاولة لاحقاً."
  ]
};
export const domainErrors = {
  CANNOT_DISABLE_SELF: { status: 409, message: 'لا يمكنك تعطيل حسابك الحالي.' },
  REASON_REQUIRED: { status: 422, message: 'يجب إدخال سبب الإجراء.' },
  USER_HAS_RESPONSIBILITIES: { status: 409, message: 'يجب إعادة إسناد المعاملات وتعيين رئيس بديل قبل تعطيل الحساب.' },
  LAST_ADMIN: { status: 409, message: 'لا يمكن تعطيل آخر مدير مخوّل بإدارة المستخدمين.' },
  USER_STATE_CONFLICT: { status: 409, message: 'يتعارض تغيير حالة الحساب مع مسؤولياته الحالية.' },
  DUPLICATE_NATIONAL_ID: { status: 409, message: 'الرقم الوطني مسجل مسبقاً.' },
  DAILY_LIMIT_REACHED: { status: 409, message: 'تم بلوغ الحد اليومي المسموح للمعاملات.' },
  STALE_TRANSACTION: { status: 409, message: 'تغيّرت حالة المعاملة. يرجى تحديث البيانات قبل المتابعة.' },
  INVALID_TRANSITION: { status: 409, message: 'لا يمكن تنفيذ الإجراء في الحالة الحالية للمعاملة.' },
  INVALID_CREDENTIALS: { status: 401, message: 'اسم المستخدم أو كلمة المرور غير صحيحة.' },
  SESSION_EXPIRED: { status: 401, message: 'انتهت جلسة العمل. يرجى تسجيل الدخول مجدداً.' },
} as const;
