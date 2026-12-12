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
  DAILY_COUNTER_INCONSISTENT: {status:409,message:'عداد المعاملات اليومية غير متطابق مع السجل. يرجى مراجعة الإدارة.'},
  DOCUMENT_UPLOAD_BUSY: {status:503,message:'خدمة رفع الوثائق مشغولة حالياً. يرجى المحاولة لاحقاً.'},
  CURRENT_PASSWORD_INVALID: {status:422,message:'كلمة المرور الحالية غير صحيحة.'},
  PASSWORD_UNCHANGED: {status:422,message:'يجب أن تختلف كلمة المرور الجديدة عن الحالية.'},
  REPORT_FILTER_INVALID: {status:422,message:'نطاق التقرير غير صالح.'},
  AUDIT_FILTER_INVALID: {status:422,message:'نطاق البحث في سجل التدقيق غير صالح.'},
  SETTING_NOT_FOUND: {status:404,message:'الإعداد المطلوب غير معروف أو غير متاح.'},
  SETTING_VALUE_INVALID: {status:422,message:'قيمة الإعداد خارج الحدود المسموح بها.'},
  TRACKING_POLICY_REQUIRED: {status:503,message:'يجب ضبط مدة صلاحية رابط التتبع قبل إصدار رمز QR.'},
  INVALID_COMMUNICATION_OUTCOME: {status:422,message:'نتيجة التواصل لا تتوافق مع قناة التواصل المختارة.'},
  DOCUMENT_STORAGE_UNAVAILABLE: {status:503,message:'التخزين الخاص للوثائق غير متاح حالياً.'},
  DOCUMENT_SCAN_UNAVAILABLE: {status:503,message:'خدمة فحص سلامة الملفات غير متاحة. لم تُقبل الوثيقة.'},
  DOCUMENT_SCAN_BLOCKED: {status:422,message:'لم يجتز الملف فحص السلامة. يرجى اختيار ملف آمن.'},
  INVALID_DOCUMENT_REQUEST: {status:422,message:'اختر وثائق فعالة دون تكرار، مع وثيقة إلزامية واحدة على الأقل وموعد صالح.'},
  UPLOAD_LINK_INVALID: {status:404,message:'رابط الاستكمال غير صالح أو منتهي أو تم إبطاله.'},
  UPLOAD_POLICY_REQUIRED: {status:503,message:'لم تضبط مدة صلاحية رابط استكمال الوثائق بعد.'},
  TRACKING_LINK_INVALID: { status:404,message:'رابط التتبع غير صالح أو منتهي أو تم إبطاله. يرجى مراجعة النافذة الواحدة للحصول على وصل جديد.' },
  REOPEN_ORIGINAL_DEPARTMENT: { status:409,message:'يجب إعادة فتح المعاملة في قسم الإغلاق ما دام رئيسه متاحاً.' },
  NO_ACTIVE_TRACKING_TOKEN: { status:409,message:'لا يوجد رمز تتبع غير مبطل لهذه المعاملة.' },
  OPEN_DOCUMENT_REQUEST: { status:409,message:'توجد طلبات وثائق مفتوحة. يجب تسويتها قبل تنفيذ الإجراء.' },
  REGISTRATION_WINDOW_REQUIRED: { status:409,message:'يجب تسجيل المعاملة من النافذة الواحدة الفعالة.' },
  INVALID_SUBMITTER: { status:422,message:'يجب أن يكون مقدم المعاملة مختلفاً عن صاحبها.' },
  DAILY_POLICY_REQUIRED: { status:503,message:'لم تُضبط سياسة الحد اليومي للمعاملات بعد. يرجى التواصل مع مدير النظام.' },
  OVERRIDE_NOT_REQUIRED: { status:422,message:'لم يتم تجاوز الحد اليومي، فلا حاجة للاستثناء.' },
  TRACKING_POLICY_INVALID: { status:503,message:'إعداد صلاحية رمز التتبع غير صالح.' },
  INVALID_REQUIREMENTS: { status: 422, message: 'قائمة الوثائق المطلوبة غير صالحة أو تحتوي على تكرار.' },
  REQUIREMENT_DELETE_UNAVAILABLE: { status: 503, message: 'إزالة متطلبات الوثائق تحتاج تفعيل صلاحية قاعدة البيانات المخصصة.' },
  INVALID_GRANTS: { status: 422, message: 'الصلاحيات المحددة غير صالحة أو لا تتوافق مع نطاق الدور.' },
  PROTECTED_ROLE: { status: 409, message: 'لا يمكن تغيير خصائص الدور النظامي المحمية.' },
  INVALID_PLACEMENT: { status: 422, message: 'الجهة المختارة غير متوافقة مع دور الموظف أو غير فعالة.' },
  DUPLICATE_RECORD: { status: 409, message: 'يوجد سجل آخر بالقيمة نفسها.' },
  RELATED_RECORD_CONFLICT: { status: 409, message: 'يتعارض الإجراء مع سجلات أو مسؤوليات مرتبطة.' },
  INACTIVE_DESTINATION: { status: 409, message: 'يجب اختيار جهة فعالة.' },
  INVALID_DEPARTMENT_HEAD: { status: 422, message: 'يجب اختيار رئيس فعال من أعضاء القسم.' },
  ACTIVE_DEPENDENCIES: { status: 409, message: 'توجد سجلات فعالة مرتبطة؛ عالجها قبل تعطيل السجل أو نقله.' },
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
