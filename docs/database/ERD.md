# مسار — نموذج البيانات (ERD)

| | |
|---|---|
| **الإصدار** | 0.2 (مرشح للاعتماد) |
| **التاريخ** | 2026-12-09 |
| **يستجيب لـ** | `ERD_BACKEND_REVIEW.md` (مراجعة v0.1) |
| **الكود** | `src/database/schema/` · `src/database/sql/` · `drizzle/` |
| **البيئة** | PostgreSQL 17 · Drizzle ORM 0.45 · Better Auth 1.7 |
| **التحقق** | 49 اختباراً ناجحاً: 42 على **PostgreSQL 17.12 حقيقي** باتصالات مستقلة، و7 اختبارات وحدة (§14) |

> **ملاحظة على المراجع:** المراجعة تحيل إلى `PROJECT_BRIEF.md` v1.2 و`IMPLEMENTATION_PLAN.md` v1.2، ولم يكونا متاحين عند إعداد هذه النسخة. كل ما يخص V1.2 هنا مبني على نص المراجعة نفسها، وكل نقطة تحتاج قراراً من هاتين الوثيقتين مسجلة في §15.

---

## 1. ما الذي تغيّر عن v0.1

| بند المراجعة | ما تم | أين |
|---|---|---|
| CORE-01 حقول ناقصة | `initial_department_id` على النوع، `whatsapp_phone`، `actor_department_id` و`occurred_at` ظاهرة في الرسم، فهرس التدقيق الزمني | §3، §4 |
| CORE-02 آلة الحالات والتناسق | 10 حالات + مصفوفة انتقالات بالصلاحية والنطاق. قيود بين الجداول عبر **Deferred Constraint Triggers** (وليس CHECK). نموذج فاعل صريح (موظف/مواطن/نظام) | §5، §11 |
| CORE-03 الزيارات والإسناد | فصل `transaction_stays` إلى `department_visits` + `assignments` + `status_intervals`. رقم الزيارة تحسبه قاعدة البيانات | §6 |
| CORE-04 معادلات التأخير | مقياسان منفصلان (إجمالي وإداري) بنفس `as_of`، وفترات الإغلاق مستثناة. الاعتماد الرسمي معلّق | §7 |
| CORE-05 توقيت المتزامن | وقت واحد من `clock_timestamp()` **بعد** القفل، ولا يتراجع الزمن (Trigger) | §8 |
| CORE-06 RBAC | `roles` / `permissions` / `role_permissions` مع النطاق، ودور واحد لكل مستخدم عبر `users.role` → `roles.code` | §9 |
| P1 الوحدات | الوثائق والنواقص، الجهات الخارجية، رموز المواطن (QR)، الحد اليومي، التواصل، الإشعارات، الإعدادات | §10 |
| P1 السلامة | فصل دور الـMigrations عن دور التشغيل، وسحب UPDATE/DELETE من التطبيق على السجلات | §12 |
| بند 3 في خطة التسليم (تناقض v0.1) | في v0.1 وُلِّدت الـMigration **مؤقتاً للاختبار فقط** ولم تُسلَّم. في v0.2 سُلِّمت الـMigrations كاملة في `drizzle/` كمسودة تُجمَّد عند الاعتماد | §13 |
| بند 4 (PostgreSQL حقيقي) | كل الاختبارات على PostgreSQL 17.12 بقاعدة نظيفة لكل ملف، وباتصالات مستقلة للتزامن | §14 |

**ما بقي كما هو** (وفق §2 من المراجعة): فصل الحالة الحالية عن سجل الأحداث وعن الإسقاطات، وUUID للكيانات، و`bigint identity` للأحداث، ولقطة `target_days`، وقسم المنفذ التاريخي، و`ON DELETE RESTRICT`، والذرية، والقفل، و`timestamptz`.

---

## 2. النطاق والمراحل

| المرحلة | الوحدات | الجداول |
|---|---|---|
| **النواة (V1)** | المعاملات، الحركة، المدد، الأدوار والصلاحيات، التدقيق | 22 جدولاً |
| **V1.2، مرحلة لاحقة بقرار** | الوثائق والنواقص، رفع المواطن، الإشعارات، الإعدادات، التواصل | 8 جداول |

**القرار المقترح:** نُنشئ **كل الجداول الثلاثين** من الآن، لأن تصميمها مكتمل ومختبر، وإضافتها لاحقاً تعني Migrations إضافية على بيانات حية. **التنفيذ البرمجي** (Endpoints) للوحدات اللاحقة يكون بالمراحل حسب قرار النطاق. الحد اليومي ورمز QR والجهات الخارجية مطلوبة صراحةً، فهي ضمن النواة.

---

## 3. المخططات

### 3.1 النواة: المعاملة وإسقاطاتها

```mermaid
erDiagram
    citizens ||--o{ transactions : "صاحب المعاملة"
    citizens |o--o{ transactions : "مقدّمها (اختياري)"
    transaction_types ||--o{ transactions : "النوع"
    departments ||--o{ transaction_types : "القسم الأول"
    departments |o--o{ transactions : "الجهة الحالية"
    users |o--o{ transactions : "المسؤول الحالي"

    transactions ||--|{ transaction_events : "سجل الحركة"
    transactions ||--|{ department_visits : "زيارات الأقسام"
    department_visits ||--o{ assignments : "إسنادات داخل الزيارة"
    transactions ||--|{ status_intervals : "فترات الحالة"
    transaction_events ||--o{ department_visits : "حدث الوصول/المغادرة"
    transaction_events ||--o{ assignments : "أحداث الإسناد"
    transaction_events ||--o{ status_intervals : "حدث البداية/النهاية"

    transactions {
        uuid id PK
        text tracking_no UK "NOT NULL"
        uuid citizen_id FK "NOT NULL"
        uuid submitter_citizen_id FK "NULL"
        uuid type_id FK "NOT NULL"
        text subject "NOT NULL"
        text description "NULL"
        int target_days "NOT NULL، لقطة"
        enum status "NOT NULL"
        uuid current_department_id FK "NULL عند الإغلاق فقط"
        uuid current_user_id FK "NULL = بانتظار التوجيه"
        smallint reopen_count "NOT NULL"
        timestamptz last_event_at "NOT NULL"
        uuid limit_override_by FK "NULL"
        text limit_override_reason "NULL"
        timestamptz created_at "NOT NULL"
        uuid created_by FK "NOT NULL"
        uuid created_department_id FK "NOT NULL"
        timestamptz closed_at "NULL"
        uuid closed_by FK "NULL"
        uuid closed_department_id FK "NULL"
        text close_reason "NULL"
        timestamptz updated_at "NOT NULL"
    }
    transaction_events {
        bigint id PK "الترتيب"
        uuid transaction_id FK "NOT NULL"
        enum type "NOT NULL"
        enum from_status "NULL"
        enum to_status "NULL"
        enum actor_type "USER|CITIZEN|SYSTEM"
        uuid actor_user_id FK "عند USER"
        uuid actor_access_token_id FK "عند CITIZEN"
        uuid actor_department_id FK "لقطة"
        uuid from_department_id FK "NULL"
        uuid from_user_id FK "NULL"
        uuid to_department_id FK "NULL"
        uuid to_user_id FK "NULL"
        text note "إلزامي لأحداث معينة"
        jsonb details "NULL"
        timestamptz occurred_at "NOT NULL"
        timestamptz recorded_at "NOT NULL"
    }
    department_visits {
        bigint id PK
        uuid transaction_id FK "NOT NULL"
        uuid department_id FK "NOT NULL"
        smallint visit_no "تحسبه قاعدة البيانات"
        timestamptz arrived_at "NOT NULL"
        timestamptz left_at "NULL = مفتوحة"
        bigint arrival_event_id FK "NOT NULL"
        bigint departure_event_id FK "NULL"
    }
    assignments {
        bigint id PK
        uuid transaction_id FK "NOT NULL"
        bigint visit_id FK "NOT NULL"
        uuid user_id FK "NOT NULL"
        timestamptz assigned_at "NOT NULL"
        timestamptz received_at "NULL"
        timestamptz ended_at "NULL = مفتوح"
        bigint assign_event_id FK "NOT NULL"
        bigint receive_event_id FK "NULL"
        bigint end_event_id FK "NULL"
    }
    status_intervals {
        bigint id PK
        uuid transaction_id FK "NOT NULL"
        enum status "NOT NULL"
        timestamptz started_at "NOT NULL"
        timestamptz ended_at "NULL = الحالية"
        bigint start_event_id FK "NOT NULL"
        bigint end_event_id FK "NULL"
    }
```

### 3.2 التنظيم والصلاحيات والهوية

```mermaid
erDiagram
    directorates ||--|{ departments : "تضم"
    departments |o--o| users : "رئيس القسم head_user_id"
    departments ||--o{ users : "أعضاء"
    directorates |o--o{ users : "مدير المديرية"
    roles ||--o{ users : "دور واحد"
    roles ||--o{ role_permissions : ""
    permissions ||--o{ role_permissions : ""
    users ||--o{ sessions : ""
    users ||--o{ accounts : "كلمة السر"
    users |o--o{ audit_logs : "المنفّذ"

    directorates {
        uuid id PK
        text name UK
        bool is_active
    }
    departments {
        uuid id PK
        uuid directorate_id FK "NOT NULL"
        text name "فريد ضمن المديرية"
        uuid head_user_id FK,UK "NULL"
        bool is_single_window "واحد فقط"
        bool is_active
    }
    roles {
        text code PK
        text name_ar
        enum anchor "NONE|DEPARTMENT|DIRECTORATE"
        bool is_system
        bool is_active
    }
    permissions {
        text code PK
        text name_ar
        text category
    }
    role_permissions {
        text role_code PK,FK
        text permission_code PK,FK
        enum scope "OWN|DEPARTMENT|DIRECTORATE|ALL"
    }
    users {
        uuid id PK
        text username UK "NOT NULL"
        text email UK "مولّد"
        text role FK "NOT NULL → roles.code"
        bool banned "NOT NULL = معطّل"
        uuid department_id FK "حسب anchor"
        uuid directorate_id FK "حسب anchor"
    }
    audit_logs {
        bigint id PK
        uuid actor_id FK "NULL لدخول فاشل"
        text action "NOT NULL"
        text entity_type
        text entity_id
        jsonb before
        jsonb after
        timestamptz created_at "NOT NULL"
    }
```

### 3.3 الوحدات: الوثائق، الخارج، المواطن، الحد اليومي، التواصل

```mermaid
erDiagram
    transaction_types ||--o{ type_requirements : "متطلبات"
    document_types ||--o{ type_requirements : ""
    transactions ||--o{ document_requests : "طلبات نواقص"
    document_requests ||--|{ requested_documents : "عناصر"
    document_types |o--o{ requested_documents : ""
    requested_documents ||--o{ document_uploads : "محاولات رفع"
    citizen_access_tokens |o--o{ document_uploads : "رفع المواطن"

    transactions ||--o{ citizen_access_tokens : "QR والروابط"
    citizens ||--o{ citizen_access_tokens : ""
    document_requests |o--o{ citizen_access_tokens : "رابط رفع"

    external_entities ||--o{ external_transfers : ""
    transactions ||--o{ external_transfers : "خروج وعودة"

    citizens ||--o{ daily_transaction_counters : "عداد يومي"
    transactions ||--o{ communications : ""
    users ||--o{ notifications : "المستلم"

    citizen_access_tokens {
        uuid id PK
        enum purpose "TRACKING|UPLOAD"
        uuid transaction_id FK "NOT NULL"
        uuid citizen_id FK "NOT NULL"
        uuid document_request_id FK "عند UPLOAD فقط"
        bytea token_hash UK "SHA-256"
        uuid issued_by FK "NOT NULL"
        timestamptz expires_at "NULL"
        timestamptz revoked_at "NULL"
    }
    external_transfers {
        uuid id PK
        uuid transaction_id FK
        uuid external_entity_id FK
        text reason "NOT NULL"
        uuid internal_owner_id FK "NOT NULL"
        timestamptz sent_at "NOT NULL"
        timestamptz returned_at "NULL = في الخارج"
    }
    daily_transaction_counters {
        uuid citizen_id PK,FK
        date local_date PK "تاريخ دمشق"
        enum role PK "OWNER|SUBMITTER"
        int count
    }
    document_uploads {
        uuid id PK
        uuid requested_document_id FK
        enum source "STAFF|CITIZEN_LINK"
        text storage_key UK "تخزين خاص"
        text mime_type
        bigint size_bytes
        char64 sha256
        enum scan_status
        enum review_status
    }
```

> الرسوم تعرض الأعمدة المهمة. المرجع الكامل لكل عمود (النوع وNULL والقيم الافتراضية) هو ملفات `src/database/schema/*.ts`، وهي ما تُولَّد منه الـMigrations.

---

## 4. الجداول (30)

| # | الجدول | الدور | FR / الوحدة | المرحلة |
|---|---|---|---|---|
| 1 | `directorates` | المديريات: للتجميع والتقارير ونطاق مدير المديرية | FR-13 | النواة |
| 2 | `departments` | الأقسام، مع `head_user_id` و`is_single_window` | FR-13 | النواة |
| 3 | `roles` | الأدوار الديناميكية ومرتكزها (anchor) | CORE-06 | النواة |
| 4 | `permissions` | كتالوج الصلاحيات | CORE-06 | النواة |
| 5 | `role_permissions` | منح الصلاحية للدور مع النطاق | CORE-06 | النواة |
| 6–9 | `users` / `sessions` / `accounts` / `verifications` | Better Auth (مع تعديلات §9.3) | FR-13 | النواة |
| 10 | `citizens` | المواطن، مع رقم واتساب | FR-01 | النواة |
| 11 | `transaction_types` | النوع، المدة، **القسم الأول** | FR-02 | النواة |
| 12 | `tracking_counters` | عداد رقم التتبع السنوي | FR-03 | النواة |
| 13 | `transactions` | الحالة الحالية | FR-03، FR-07 | النواة |
| 14 | `transaction_events` | سجل الحركة، للإضافة فقط | FR-05..08، FR-14 | النواة |
| 15 | `department_visits` | زيارات الأقسام (إسقاط) | FR-09 | النواة |
| 16 | `assignments` | إسناد الموظفين داخل الزيارة (إسقاط) | FR-09 | النواة |
| 17 | `status_intervals` | فترات الحالات (إسقاط) | FR-09، FR-11، FR-12 | النواة |
| 18 | `citizen_access_tokens` | رمز QR ورابط الرفع | V1.2 | النواة (QR) |
| 19 | `external_entities` | الجهات الخارجية | V1.2 | النواة |
| 20 | `external_transfers` | خروج المعاملة وعودتها | V1.2 | النواة |
| 21 | `daily_transaction_counters` | الحد اليومي | V1.2 | النواة |
| 22 | `audit_logs` | التدقيق الإداري، للإضافة فقط | FR-14 | النواة |
| 23 | `document_types` | كتالوج الوثائق | V1.2 | لاحقة |
| 24 | `type_requirements` | وثائق كل نوع | V1.2 | لاحقة |
| 25 | `document_requests` | طلب نواقص | V1.2 | لاحقة |
| 26 | `requested_documents` | عناصر الطلب (لقطة الاسم والإلزام) | V1.2 | لاحقة |
| 27 | `document_uploads` | محاولات الرفع (لا شيء يُستبدل) | V1.2 | لاحقة |
| 28 | `communications` | محاولات التواصل ونتيجتها | V1.2 | لاحقة |
| 29 | `notifications` | إشعارات الموظفين | V1.2 | لاحقة |
| 30 | `settings` | إعدادات العمل (بلا أسرار) | V1.2 | لاحقة |

---

## 5. آلة الحالات (CORE-02)

### 5.1 الحالات

| الحالة | المعنى | مفتوحة | المسؤول | تُحسب في الزمن الإداري |
|---|---|---|---|---|
| `NEW` | لحظية عند التسجيل، **لا يمكن حفظها** (Trigger) | — | — | — |
| `TRANSFERRED` | بانتظار التوجيه (بلا موظف) أو الاستلام (بموظف) | ✅ | قسم أو موظف | ✅ |
| `IN_PROGRESS` | قيد المعالجة | ✅ | موظف | ✅ |
| `WAITING_CITIZEN` | بانتظار المواطن (نواقص أو معلومات) | ✅ | موظف | ❌ (تُعرض منفصلة) |
| `DOCUMENTS_REVIEW` | المواطن رفع، والموظف يراجع | ✅ | موظف | ✅ |
| `AT_EXTERNAL` | لدى جهة خارجية، والمسؤول الداخلي باقٍ | ✅ | موظف | ❌ (تُعرض منفصلة) |
| `REOPENED_REVIEW` | "قيد المراجعة" بعد إعادة الفتح، لدى رئيس القسم | ✅ | رئيس القسم | ✅ |
| `COMPLETED` / `REJECTED` / `CANCELLED` | مغلقة | ❌ | لا أحد | ❌ |

**التأخير مؤشر وليس حالة** (كما طلبت المراجعة).

### 5.2 مصفوفة الانتقالات

| من | إلى | الإجراء / الحدث | الصلاحية | النطاق |
|---|---|---|---|---|
| — | `NEW`→`TRANSFERRED` | تسجيل: `CREATED` + `TRANSFERRED` إلى القسم الأول للنوع (لرئيسه) | `transaction.create` | ALL |
| `TRANSFERRED` (بلا موظف) | `TRANSFERRED` (بموظف) | توجيه `ASSIGNED` | `transaction.assign` | DEPARTMENT |
| `TRANSFERRED` | `IN_PROGRESS` | استلام `RECEIVED` (المسند إليه، أو الرئيس ذاتياً) | `transaction.receive` | OWN |
| `IN_PROGRESS` | `TRANSFERRED` | تحويل `TRANSFERRED` لقسم أو موظف | `transaction.transfer` | OWN |
| `IN_PROGRESS` | `WAITING_CITIZEN` | طلب استكمال، أو `DOCUMENTS_REQUESTED` | `transaction.change_status` / `document.request` | OWN |
| `WAITING_CITIZEN` | `IN_PROGRESS` | استئناف | `transaction.change_status` | OWN |
| `WAITING_CITIZEN` | `DOCUMENTS_REVIEW` | رفع المواطن `DOCUMENT_UPLOADED` (فاعل: مواطن عبر رمز) | رمز UPLOAD صالح | الطلب فقط |
| `DOCUMENTS_REVIEW` | `IN_PROGRESS` / `WAITING_CITIZEN` | قبول أو رفض بسبب `DOCUMENT_REVIEWED` | `document.review` | OWN / DEPARTMENT |
| `IN_PROGRESS` | `AT_EXTERNAL` | إرسال `SENT_EXTERNAL` | `transaction.send_external` | OWN |
| `AT_EXTERNAL` | `IN_PROGRESS` | عودة `RETURNED_EXTERNAL` | `transaction.send_external` | OWN |
| `IN_PROGRESS` | `COMPLETED` | إنجاز | `transaction.complete` | OWN |
| `IN_PROGRESS` | `REJECTED` | رفض (سبب إلزامي) | `transaction.reject` | OWN |
| أي حالة مفتوحة | `CANCELLED` | إلغاء (سبب إلزامي) | `transaction.cancel` | ALL |
| مغلقة | `REOPENED_REVIEW` | `REOPENED` (سبب إلزامي) لدى رئيس قسم الإغلاق | `transaction.reopen` | DEPARTMENT / DIRECTORATE |
| `REOPENED_REVIEW` | `IN_PROGRESS` / `TRANSFERRED` / مغلقة | قرار المراجعة | حسب الإجراء | — |
| `TRANSFERRED` / `IN_PROGRESS` | `TRANSFERRED` | إعادة توجيه طارئة `REDIRECTED` (سبب إلزامي) | `transaction.redirect` | DIRECTORATE / ALL |

**قواعد ثابتة:**
- **لا تحويل عادي بعد الإغلاق.** الطريق الوحيد لإعادة المعاملة للعمل هو إعادة الفتح.
- **الاستلام يتطلب** أن يكون المنفّذ هو المسند إليه، أو رئيس القسم الحالي إن لم يُسند لأحد.
- **التوجيه والتحويل** لا يكونان إلا إلى مستخدم **نشط وعضو في القسم المستهدف**، وتفرض قاعدة البيانات ذلك عند الإدراج (§11).
- **إعادة الفتح عند غياب رئيس القسم:** يختار المُخوَّل (مدير المديرية أو المدير) قسماً له رئيس نشط، وإلا ترفض العملية برسالة واضحة.
- **أسباب** الرفض والإلغاء وإعادة الفتح والتوجيه الطارئ والاستثناء من الحد اليومي **إلزامية** (CHECK على `transaction_events`).

### 5.3 نموذج الفاعل

| `actor_type` | المعرّف | متى |
|---|---|---|
| `USER` | `actor_user_id` | كل إجراءات الموظفين |
| `CITIZEN` | `actor_access_token_id` | رفع الوثائق عبر الرابط. **لا حساب مواطن ولا حساب وهمي**، والرمز الخام لا يُخزَّن |
| `SYSTEM` | لا شيء | إجراءات آلية مستقبلية (مثل انتهاء صلاحية رابط) |

---

## 6. الإسقاطات: الزيارات والإسناد والحالات (CORE-03)

### 6.1 لماذا ثلاثة إسقاطات بدل `transaction_stays`

في v0.1 كان صف المرحلة يخلط "وجود المعاملة في القسم" مع "مسؤولية موظف بعينه"، فكان الاستلام الذاتي لرئيس القسم يمحو فترة انتظار التوجيه. الآن:

| الإسقاط | يجيب عن | الصف المفتوح |
|---|---|---|
| `department_visits` | كم بقيت في القسم؟ كم مرة مرت به؟ | واحد على الأكثر لكل معاملة |
| `assignments` | من كان مسؤولاً، ومتى أُسند إليه، ومتى استلم؟ | واحد على الأكثر لكل معاملة |
| `status_intervals` | كم من الوقت في كل حالة (انتظار مواطن، خارج، مغلقة)؟ | واحد بالضبط لكل معاملة |

الإسقاطات الثلاثة **قابلة لإعادة البناء بالكامل** من `transaction_events` بالدالة `projectEvents()` في `src/database/projections/projection.ts`. اختبار على PostgreSQL يثبت أن ناتج إعادة البناء يطابق الصفوف المخزنة حرفياً.

### 6.2 مثال المراجعة: قانوني → مالي → قانوني

| الخطوة | `department_visits` | `assignments` |
|---|---|---|
| تصل للقانوني (بلا موظف) | قانوني، زيارة **1** | — |
| الرئيس يوجّه لأحمد | (نفس الزيارة) | أحمد |
| أحمد يحوّل لسارة داخل القانوني | (نفس الزيارة) | أحمد ينتهي، سارة تبدأ |
| تُحوَّل للمالي | قانوني 1 تُغلق، مالي **1** | سارة تنتهي |
| تعود للقانوني | مالي تُغلق، قانوني **2** | — |

رقم الزيارة = `MAX(visit_no) + 1` لنفس (المعاملة، القسم)، **يحسبه Trigger** وليس التطبيق، فلا يمكن أن يعتمد على عدد الصفوف أو يخطئ.

### 6.3 تعريف الفترات بلا ازدواج

| الفترة | التعريف | المصدر |
|---|---|---|
| انتظار التوجيه | من وصول الزيارة حتى أول `assigned_at` فيها | visits + assignments |
| انتظار الاستلام | `assigned_at` → `received_at` | assignments |
| مسؤولية الموظف | `received_at` → `ended_at` | assignments |
| مدة القسم | `arrived_at` → `left_at` | visits |
| انتظار المواطن / الخارج / المراجعة | مجموع فترات الحالة المعنية | status_intervals |

**الاستلام الذاتي لرئيس القسم** يُنشئ صف إسناد جديداً (`assigned_at = received_at`)، فتبقى فترة انتظار التوجيه محفوظة. **مدة القسم ومدة الموظف متداخلتان بطبيعتهما**، فلا تُجمعان معاً لتكوين الإجمالي أبداً. الإجمالي يُحسب من `status_intervals` فقط.

### 6.4 كيف يكتب كل إجراء

كل إجراء = Transaction واحدة: قفل صف المعاملة ← وقت واحد ← الحدث ← الإسقاطات ← الحالة الحالية ← COMMIT، وعند الـCOMMIT تتحقق قاعدة البيانات من التناسق كاملاً (§11). مرجع التنفيذ هو `test/database/actions.ts`، وستتبعه خدمات NestJS خطوة بخطوة.

| الإجراء | الحدث | الزيارة | الإسناد | فترة الحالة |
|---|---|---|---|---|
| تسجيل | `CREATED` + `TRANSFERRED` | فتح (القسم الأول) | — | `NEW` [t,t] ثم `TRANSFERRED` |
| توجيه | `ASSIGNED` | — | فتح (غير مستلَم) | — |
| استلام | `RECEIVED` | — | `received_at`، أو صف جديد للرئيس | → `IN_PROGRESS` |
| تحويل داخل القسم | `TRANSFERRED` | — | إنهاء + فتح | → `TRANSFERRED` |
| تحويل لقسم آخر | `TRANSFERRED` | إغلاق + فتح | إنهاء (+ فتح إن حُدد موظف) | → `TRANSFERRED` |
| انتظار / استئناف | `STATUS_CHANGED` | — | — | تبديل |
| إرسال / عودة من الخارج | `SENT_EXTERNAL` / `RETURNED_EXTERNAL` + صف `external_transfers` | — | **يبقى مفتوحاً** | تبديل |
| إغلاق | `STATUS_CHANGED` | إغلاق | إنهاء | → حالة الإغلاق |
| إعادة فتح | `REOPENED` | فتح (قسم الإغلاق) | فتح للرئيس (مستلَم) | → `REOPENED_REVIEW` |

---

## 7. المدد والتأخير (CORE-04)

### 7.1 المقاييس (كلها بنفس `as_of` داخل التقرير الواحد)

```text
elapsed          = (closed_at أو as_of) − created_at
closed_periods   = مجموع فترات COMPLETED/REJECTED/CANCELLED التي أُعيد فتحها بعدها
active_elapsed   = elapsed − closed_periods
citizen_wait     = مجموع فترات WAITING_CITIZEN
external         = مجموع فترات AT_EXTERNAL
admin_time       = active_elapsed − citizen_wait − external
target           = target_days × 86400

late_by_elapsed  = active_elapsed > target     ← قراءة FR-09 الحرفية
late_by_admin    = admin_time    > target      ← القراءة التي نوصي بها
```

- **الدقة:** ثوانٍ صحيحة، ويُقرَّب كل فترة مرة واحدة فقط. التقريب للعرض يتم في الواجهة.
- **اليوم التقويمي** = 86400 ثانية من لحظة الإنشاء، وليس حدود اليوم المحلي. أما "اليوم" في مؤشرات لوحة التحكم (الواردة اليوم) فهو يوم دمشق المحلي.
- **التقارير تعرض المقياسين معاً،** فلا يضيع معنى FR-09 أياً كان القرار.
- **مثال المراجعة** (عمر 8 أيام، انتظار 4، هدف 5): `late_by_elapsed = نعم`، `late_by_admin = لا`. هذه حالة اختبار ناجحة.
- **متأخرة مفتوحة** = مفتوحة ومقياسها الرسمي تجاوز الهدف الآن. **منجزة بعد الموعد** = مغلقة، ومقياسها عند الإغلاق تجاوز الهدف. تقرير المتأخرات يفصل بينهما.
- **تقارير الإنجاز** تعد المعاملة **مرة واحدة** عند إغلاقها الأخير، ودورات الإغلاق السابقة تظهر في الـTimeline وفي `reopen_count`.

### 7.2 قرارات تحتاج اعتماداً (§15)

المؤشر الرسمي للتأخير، وهل تتوقف الساعة أثناء الإغلاق (نوصي: نعم)، وهل `DOCUMENTS_REVIEW` و`REOPENED_REVIEW` وانتظار الاستلام من الزمن الإداري (نوصي: نعم، لأنها مسؤولية الموظفين).

---

## 8. التوقيت والتزامن (CORE-05)

| القاعدة | التطبيق |
|---|---|
| وقت الإجراء | `SELECT … GREATEST(clock_timestamp(), last_event_at) … FOR UPDATE`: يُؤخذ **بعد** الحصول على القفل، ويُستخدم لكل صفوف الإجراء |
| لا تراجع في الزمن | Trigger يرفض حدثاً وقته أقدم من آخر حدث للمعاملة، و`last_event_at` يجب أن يساوي آخر حدث |
| ترتيب الأحداث | بالـ`id` لا بالوقت، لأن أحداث الإجراء الواحد تحمل الوقت نفسه |
| التسجيل (لا صف لقفله بعد) | قفل صف `tracking_counters` للسنة، وصف `daily_transaction_counters` للمواطن، عبر `INSERT … ON CONFLICT DO UPDATE … RETURNING` |
| انحراف ساعة الخادم | `GREATEST(…, last_event_at)` يمنع الأزمنة السالبة حتى لو رجعت الساعة. مزامنة NTP على الخادم مطلوبة تشغيلياً |
| رقم التتبع | فريد دائماً، و**بلا فجوات** كنتيجة جانبية (الـRollback يُرجع العداد). السنة = سنة دمشق المحلية |

**مُثبَت بالاختبار:** طلبا استلام متزامنان ← فائز واحد. طلب انتظر القفل ← لم يسجّل وقتاً أقدم. 20 تسجيلاً متوازياً مع 4 فشل في المنتصف ← أرقام متتالية بلا فجوات.

---

## 9. الأدوار والصلاحيات (CORE-06)

### 9.1 النموذج

- **دور واحد لكل مستخدم:** `users.role` هو مفتاح أجنبي إلى `roles.code`. حقل الدور في Better Auth هو نفسه دور الـRBAC، فلا يوجد مصدران.
- **النطاق مع الصلاحية:** `role_permissions.scope` ∈ `OWN` / `DEPARTMENT` / `DIRECTORATE` / `ALL`.
- **مرتكز الدور (`anchor`):** يحدد ما يلزم المستخدم. `DEPARTMENT` يتطلب `department_id`، و`DIRECTORATE` يتطلب `directorate_id`، وTrigger يفرض ذلك.
- **رئيس القسم عمود** `departments.head_user_id` (فريد)، وليس علماً على الدور. "رئيس واحد لكل قسم، وشخص يرأس قسماً واحداً" صار بنيوياً.
- **الأدوار الجديدة** ينشئها المدير من الواجهة (`role.manage`). أدوار النظام (`is_system`) لا تُحذف.

### 9.2 المنح الافتراضية

| الصلاحية | ADMIN | مدير المديرية | رئيس القسم | موظف القسم | النافذة |
|---|---|---|---|---|---|
| `transaction.create` | ALL | | | | ALL |
| `transaction.view` | ALL | DIRECTORATE | DEPARTMENT | DEPARTMENT | ALL |
| `transaction.receive` | ALL | | OWN | OWN | OWN |
| `transaction.assign` | ALL | | DEPARTMENT | | |
| `transaction.transfer` | ALL | | OWN | OWN | OWN |
| `transaction.change_status` | ALL | | OWN | OWN | OWN |
| `transaction.complete` | ALL | | | | OWN |
| `transaction.reject` | ALL | | OWN | OWN | |
| `transaction.cancel` | ALL | | | | ALL |
| `transaction.reopen` | ALL | DIRECTORATE | DEPARTMENT | | |
| `transaction.redirect` | ALL | DIRECTORATE | | | |
| `transaction.add_note` | ALL | | OWN | OWN | OWN |
| `transaction.send_external` | ALL | | OWN | OWN | |
| `document.request` / `document.review` | ALL | | OWN / DEPARTMENT | OWN | OWN |
| `communication.log` | ALL | | OWN | OWN | ALL |
| `access_token.issue` | ALL | | | | ALL |
| `daily_limit.override` | ALL | | | | |
| `citizen.manage` / `citizen.view_full` | ALL | | | | ALL |
| `dashboard.view` / `report.view` | ALL | DIRECTORATE | DEPARTMENT | | |
| `user.manage`، `role.manage`، `org.manage`، `type.manage`، `external_entity.manage`، `settings.manage`، `audit.view` | ALL | | | | |

**تغيير عن وثيقة القرارات 1.1:** نطاق عرض موظف القسم صار `DEPARTMENT` بدل "ما مرّ به + ما في قسمه حالياً"، لأنه أبسط ومتسق مع نموذج النطاقات. البيانات الشخصية تبقى مقنّعة له (`citizen.view_full` غير ممنوحة).

### 9.3 التطبيق وBetter Auth

- كل Endpoint يحمل صلاحيته، ويضيف الـGuard شرط النطاق إلى الاستعلام في الخلفية. الواجهة لا تُستأمن.
- **الحماية من الجلسات القديمة:** `session.cookieCache` معطّل، فالدور والتعطيل يُقرآن من قاعدة البيانات في كل طلب. التعطيل يمر عبر `banUser` الذي يلغي الجلسات، وتغيير الدور يحذف جلسات المستخدم في نفس العملية.
- **إضافة admin في Better Auth** تُستخدم كأداة داخلية (`createUser` و`banUser`) من خدماتنا فقط، و`adminRoles: ['ADMIN']`. منطق الصلاحيات كله في جداولنا.
- **آخر مدير:** Trigger يمنع تعطيل أو تغيير دور آخر مستخدم نشط يملك `user.manage` بنطاق `ALL`.

---

## 10. الوحدات (P1)

### 10.1 رمز QR للمعاملة (طلب الفريق)

**المطلوب:** عند تسجيل المعاملة يُنشأ QR يربط المعاملة بالمواطن.

**التصميم:** الـQR يحمل رابطاً فيه **رمز عشوائي** (256 بت)، مثل `https://<host>/t/<token>`. صف `citizen_access_tokens` يربط هذا الرمز بـ:

| الحقل | القيمة |
|---|---|
| `transaction_id` | معرّف المعاملة |
| `citizen_id` | معرّف المواطن صاحبها |
| `issued_by` | الموظف الذي أصدره |
| `purpose` | `TRACKING` |

**لماذا لا نضع المعرّفات نفسها داخل الـQR؟** لأن أي شخص يصوّر الإيصال أو يخمّن المعرّفات سيصل لبيانات المواطن، والمراجعة تشترط صراحة أن "رقم التتبع وحده ليس سراً أو وسيلة تخويل". بهذا التصميم:

- قاعدة البيانات تخزّن **SHA-256 للرمز فقط**، فتسريبها لا يكشف روابط صالحة.
- الرمز الخام يظهر مرة واحدة على الإيصال. إعادة الطباعة تصدر رمزاً جديداً وتبطل القديم، وقاعدة البيانات تضمن **رمز تتبع حياً واحداً** لكل معاملة.
- إمكانية الإبطال والانتهاء، وعداد الاستخدام، وRate Limit على مسار `/t/*`.
- الرمز لا يظهر في السجلات (logs)، والصفحة ترسل `Referrer-Policy: no-referrer`.
- **رمز الرفع (`UPLOAD`)** مقيّد بطلب نواقص واحد (CHECK).

### 10.2 الحد اليومي

- `daily_transaction_counters (citizen_id, local_date, role)`: **تاريخ دمشق المحلي**، والزيادة ذرية مع التسجيل.
- **مُثبَت:** 6 طلبات متوازية بحد 3 ← 3 نجحت و3 رُفضت، والعداد = 3.
- **الاستثناء** يُسجَّل على المعاملة (`limit_override_by` + سبب إلزامي) وكحدث `LIMIT_OVERRIDDEN`، بصلاحية `daily_limit.override`.
- **مقدّم المعاملة:** `submitter_citizen_id` اختياري، وعدّاد بدور `SUBMITTER`. هذا يسمح بمكافحة المعقّبين إذا اعتُمدت (العد باسم صاحب المعاملة وحده لا يكفي، كما نبهت المراجعة).
- **قيمة الحد**، وهل الإلغاء يُنقص العداد (نوصي: لا)، معلّقان (§15). القيمة في `settings`.

### 10.3 الجهات الخارجية

- `external_entities` كتالوج، و`external_transfers` حركة خروج وعودة: السبب (إلزامي)، ورقم الكتاب، والموقع، و**المسؤول الداخلي**، وتوقيتات الإرسال والعودة.
- **حركة مفتوحة واحدة على الأكثر** لكل معاملة، و`AT_EXTERNAL` ⇔ وجود حركة مفتوحة (Trigger عند الـCOMMIT).
- **أثناء الخروج** يبقى إسناد الموظف مفتوحاً، فهناك دائماً مسؤول داخلي. الفترة تظهر في الـTimeline وفي التقارير كـ`external`، **ولا تُضاف فوق مدة القسم** (§7).

### 10.4 الوثائق والنواقص

- **الكتالوج:** `document_types` مع أنواع الملفات المسموحة وحجمها الأقصى، و`type_requirements` لكل نوع معاملة.
- **الطلب:** `document_requests` ← `requested_documents` (لقطة الاسم والإلزام) ← `document_uploads` (كل محاولة صف جديد، ولا يُمحى أي تاريخ).
- **الرفع:**
  - مصدره موظف أو رابط مواطن (CHECK).
  - نوع الملف يُكشف من المحتوى لا من المتصفح، مع الحجم وSHA-256 وحالة الفحص.
  - الملفات في تخزين خاص عبر `storage_key`، وليست في قاعدة البيانات، ولا تُخزَّن في PWA cache.
- **المراجعة:** قبول، أو رفض بسبب إلزامي، ثم إعادة الرفع.

### 10.5 التواصل والإشعارات والإعدادات

- **`communications`:** القناة والنتيجة والرقم المستخدم (لقطة). `WHATSAPP_OPENED` تعني "فُتح واتساب" فقط، ولا تدّعي التسليم. الرسالة نص ثابت بلا قوالب.
- **`notifications`:** للموظفين فقط، مع `dedupe_key` فريد يمنع التكرار، والـAPI يعيد إشعارات المستخدم نفسه فقط.
- **`settings`:** مفاتيح معرّفة في الكود، وقيم تتحقق منها Zod، وكل تعديل يُسجَّل في التدقيق. **لا أسرار** (مكانها `.env`).

---

## 11. ما تضمنه قاعدة البيانات نفسها

### 11.1 قيود الصف الواحد (CHECK / UNIQUE / FK)

الرقم الوطني (11 رقماً، فريد، نص وليس عدداً)، والهاتف وواتساب `09XXXXXXXX`، والأسماء غير فارغة بعد `trim`. اتساق الإغلاق (الحالة ⇔ `closed_*` ⇔ لا جهة حالية)، وموظف إلزامي لكل حالة مفتوحة عدا `TRANSFERRED`. الأسباب غير فارغة. ترتيب كل التوقيتات. القيم غير السالبة. اتساق الفاعل. اتساق الاستثناء. المقدّم ≠ الصاحب. اتساق غرض الرمز. حجم الرفع موجب. سبب رفض الوثيقة. فترة مفتوحة واحدة لكل من: الزيارة، والإسناد، والحالة، والحركة الخارجية، ورمز التتبع الحي.

> **NULL في CHECK:** كل قيد على حقل قابل لـNULL مكتوب صراحة (`IS NOT NULL AND …`)، لأن `CHECK` يمرّر النتيجة المجهولة. اختبار "سبب فارغ أو NULL" يغطي ذلك.

### 11.2 قيود بين الجداول (Triggers)

| القاعدة | النوع |
|---|---|
| عند كل COMMIT يمس معاملة: فترة حالة مفتوحة واحدة = الحالة الحالية، والفترات متصلة بلا فجوات وتبدأ عند الإنشاء، وزيارة مفتوحة واحدة = القسم الحالي، وإسناد مفتوح يطابق `current_user_id` وحالة الاستلام، والمغلقة بلا زيارة ولا إسناد مفتوح، و`AT_EXTERNAL` ⇔ حركة خارجية مفتوحة، و`last_event_at` = آخر حدث، و`NEW` لا يُحفظ | **Deferred Constraint Trigger** |
| فترات الحالة لا تتداخل | `EXCLUDE USING gist` |
| رقم الزيارة = max + 1 | BEFORE INSERT |
| الإسناد: زيارة مفتوحة للمعاملة نفسها، ومستخدم نشط من قسم الزيارة (عند الإدراج فقط، فلا يُعاد كتابة التاريخ عند نقل الموظف لاحقاً) | BEFORE INSERT |
| زمن الأحداث لا يتراجع | BEFORE INSERT |
| مرتكز الدور، ودور نشط عند المنح | BEFORE INSERT/UPDATE |
| لا تعطيل ولا نقل لمستخدم لديه معاملات مفتوحة أو يرأس قسماً | BEFORE UPDATE |
| آخر مدير | Deferred |
| رئيس القسم عضو نشط فيه | BEFORE INSERT/UPDATE |
| لا تعطيل لقسم لديه معاملات مفتوحة | BEFORE UPDATE |
| السجل والتدقيق: لا UPDATE ولا DELETE ولا TRUNCATE | BEFORE (+ صلاحيات §12) |

---

## 12. الأمان والصلاحيات على مستوى قاعدة البيانات

| الدور | الاستخدام | الصلاحيات |
|---|---|---|
| `masar_owner` | تشغيل الـMigrations (`MIGRATION_DATABASE_URL`) | مالك المخطط |
| `masar_app` | الـAPI أثناء التشغيل (`DATABASE_URL`) | SELECT/INSERT/UPDATE. **لا DELETE** إلا على `sessions` و`verifications` و`role_permissions`. **لا UPDATE/DELETE/TRUNCATE** على `transaction_events` و`audit_logs`. ليس مالكاً، فلا يستطيع تعطيل الـTriggers |

- الإنشاء: `src/database/sql/roles.sql` يُشغَّل مرة واحدة بمستخدم postgres، وليس Migration.
- **التدقيق:** قيم `before/after` تُنقّى في الكود (لا كلمات سر ولا رموز ولا جلسات ولا محتوى ملفات).
- **الاحتفاظ والنسخ والاسترجاع:** سياسة معلّقة (§15). سكربت `pg_dump` / `pg_restore` يُسلَّم مع مرحلة التشغيل.

---

## 13. الـMigrations

| الملف | المحتوى | المصدر |
|---|---|---|
| `0000_extensions` | `pg_trgm`، `btree_gist` | `src/database/sql/0000_extensions.sql` |
| `0001_schema` | الجداول الثلاثون، القيود، الفهارس، الأنواع | مولّد من `src/database/schema/` |
| `0002_consistency` | EXCLUDE، رقم الزيارة، تحقق الإسناد، الزمن الرتيب، الـInvariants | `src/database/sql/consistency.sql` |
| `0003_guards` | الأدوار، المسؤوليات، آخر مدير، رئيس القسم، تعطيل القسم | `src/database/sql/guards.sql` |
| `0004_append_only` | منع تعديل السجلات | `src/database/sql/append_only.sql` |
| `0005_rbac_seed` | 5 أدوار، 29 صلاحية، المنح الافتراضية | `src/database/sql/rbac_seed.sql` |
| `0006_app_grants` | صلاحيات `masar_app` (تُتخطى إن لم يوجد الدور) | `src/database/sql/app_grants.sql` |

**الحالة:** مسودة. لم تُطبَّق على أي قاعدة مشتركة، فيمكن إعادة توليدها حتى الاعتماد. **بعد اعتماد v0.2 تُجمَّد**، وأي تغيير لاحق يكون Migration جديدة.

**التطبيق:**

```bash
psql -U postgres -f src/database/sql/roles.sql   # مرة واحدة (بعد تغيير كلمات السر)
npx drizzle-kit migrate                          # بـ MIGRATION_DATABASE_URL
```

---

## 14. الاختبارات والنتائج

**التشغيل:**

```bash
# اختبارات قاعدة البيانات: قاعدة جديدة لكل ملف، تُحذف بعده
TEST_DATABASE_ADMIN_URL=postgres://postgres:<password>@localhost:5432/postgres npm run test:db
# اختبارات الوحدة (المدد وإعادة البناء)
npm test -- src/database
```

**النتيجة الفعلية** على PostgreSQL **17.12** (2026-12-09): **42/42** + **7/7** ناجحة.

| الملف | الاختبارات |
|---|---|
| `schema.db-spec.ts` (22) | تطبيق الـMigrations على قاعدة فارغة (30 جدولاً، الامتدادان) · بذور RBAC · رقم وطني مكرر/خاطئ · هاتف وواتساب · دور غير معروف · نوع بلا مدة أو قسم أول · مرتكز القسم · مرتكز المديرية · دور غير نشط · رئيس من قسم آخر · رئيس واحد · تعطيل رئيس قسم · آخر مدير (تعطيل وتغيير دور) · نافذة واحدة · تعطيل/نقل موظف لديه عمل · تعطيل قسم لديه عمل · التوجيه الأول حسب النوع · `masar_app` بلا UPDATE/DELETE/TRUNCATE على السجلات · المالك يوقفه الـTrigger · لا تعطيل للـTriggers · لا حذف للبيانات الأساسية · حذف الجلسات المنتهية مسموح |
| `lifecycle.db-spec.ts` (15) | دورة كاملة من 18 إجراء (تسجيل ← توجيه ← استلام ← تحويل داخلي ← انتظار ← استئناف ← مالي ← استلام ذاتي ← عودة ← خارج ← عودة ← نافذة ← إنجاز ← إعادة فتح ← إنجاز) · ترقيم الزيارات · **إعادة البناء من الأحداث = المخزَّن** · المدد مع استثناء فترة الإغلاق · انتظار التوجيه منفصل عن الاستلام · 10 اختبارات Invariants وRollback |
| `concurrency.db-spec.ts` (5) | استلامان متزامنان ← فائز واحد · الطلب المنتظر لا يسجّل وقتاً أقدم · 20 تسجيلاً متوازياً مع Rollback ← أرقام بلا فجوات · الحد اليومي تحت التوازي + الاستثناء · رمز QR مخزّن كبصمة فقط |
| `projection.spec.ts` (7) | مثال المراجعة للزيارات · الاستلام الذاتي · الإغلاق · مثال وثيقة القرارات 6.4 · مثال المراجعة 8/4/5 · إعادة الفتح مع انتظار جارٍ · الخارج لا يُضاف للإداري |

---

## 15. قرارات معلّقة

| # | القرار | التوصية | المسؤول | مطلوب قبل |
|---|---|---|---|---|
| D1 | المؤشر الرسمي للتأخير: إجمالي أم إداري | إداري، مع عرض الاثنين | صاحب المشروع | تثبيت التقارير |
| D2 | هل تتوقف الساعة أثناء الإغلاق قبل إعادة الفتح | نعم | صاحب المشروع | تثبيت التقارير |
| D3 | `DOCUMENTS_REVIEW` و`REOPENED_REVIEW` وانتظار الاستلام من الزمن الإداري؟ | نعم | صاحب المشروع | تثبيت التقارير |
| D4 | اعتماد نطاق V1.2 كاملاً أم بمراحل (§2) | الجداول كلها الآن، والـEndpoints بمراحل | PM | بدء التنفيذ |
| D5 | قيمة الحد اليومي، والاستثناء ومن يملكه، وهل الإلغاء يُنقص العداد، وهل يُعد المقدّم | يُحدد لاحقاً، ولا إنقاص عند الإلغاء | صاحب المشروع | تفعيل الحد |
| D6 | مدة صلاحية رمز التتبع ورابط الرفع، وتحقق إضافي من المواطن | التتبع: حتى 30 يوماً بعد الإغلاق، والرفع: 7 أيام | صاحب المشروع | واجهة المواطن |
| D7 | أنواع الملفات وأحجامها والاحتفاظ بها | PDF/JPEG/PNG، 5MB | صاحب المشروع | وحدة الوثائق |
| D8 | الرفع الجزئي: هل يبدأ المراجعة قبل اكتمال الإلزامي؟ | لا، إلا بقرار الموظف | صاحب المشروع | وحدة الوثائق |
| D9 | سياسة واتساب وتحقق رقم واتساب | رسالة ثابتة يدوية | صاحب المشروع | وحدة التواصل |
| D10 | صيغة الرقم الوطني والهاتف الرسمية | 11 رقماً و`09XXXXXXXX` (حالياً) | صاحب المشروع | الإطلاق |
| D11 | سياسة الاحتفاظ والنسخ والاسترجاع | نسخ يومي، وحفظ 30 يوماً | الفريق + الجهة | التشغيل |
| D12 | الحصول على `PROJECT_BRIEF.md` و`IMPLEMENTATION_PLAN.md` v1.2 لمطابقة هذا المخطط | — | PM | اعتماد v0.2 |

---

## 16. بوابة اعتماد ERD v0.2

| البند | الحالة |
|---|---|
| مراجعة P0 وإغلاق التعارضات أو تسجيل قرار | ✅ CORE-01..06 منفذة. التعارضات الوظيفية في §15 (D1–D3) |
| توثيق نطاق الوحدات الجديدة وعلاقاتها | ✅ §2، §3.3، §10 |
| تطابق ERD مع الـschema والقيود الفعلية | ✅ الرسوم من نفس الكود، والاختبارات تعمل على الـMigrations المولّدة منه |
| إثبات الدورة والأزمنة والتزامن والصلاحيات باختبارات قابلة لإعادة التشغيل | ✅ 49 اختباراً، بأمر واحد (§14) |
| مراجعة الخصوصية والتدقيق والروابط والملفات | ✅ التصميم (§10.1، §10.4، §12). التنفيذ مع الـEndpoints |
| إرفاق القرارات المعلّقة مع المسؤول | ✅ §15 |
