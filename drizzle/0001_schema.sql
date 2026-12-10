CREATE TYPE "public"."access_token_purpose" AS ENUM('TRACKING', 'UPLOAD');--> statement-breakpoint
CREATE TYPE "public"."actor_type" AS ENUM('USER', 'CITIZEN', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."communication_channel" AS ENUM('PHONE', 'WHATSAPP', 'SMS', 'IN_PERSON', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."communication_outcome" AS ENUM('REACHED', 'NO_ANSWER', 'WRONG_NUMBER', 'WHATSAPP_OPENED', 'MESSAGE_SENT', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."counter_role" AS ENUM('OWNER', 'SUBMITTER');--> statement-breakpoint
CREATE TYPE "public"."document_request_status" AS ENUM('OPEN', 'PARTIALLY_SUBMITTED', 'SUBMITTED', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."permission_scope" AS ENUM('OWN', 'DEPARTMENT', 'DIRECTORATE', 'ALL');--> statement-breakpoint
CREATE TYPE "public"."requested_document_status" AS ENUM('PENDING', 'UPLOADED', 'ACCEPTED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."role_anchor" AS ENUM('NONE', 'DEPARTMENT', 'DIRECTORATE');--> statement-breakpoint
CREATE TYPE "public"."transaction_event_type" AS ENUM('CREATED', 'TRANSFERRED', 'ASSIGNED', 'RECEIVED', 'STATUS_CHANGED', 'NOTE_ADDED', 'REOPENED', 'REDIRECTED', 'DOCUMENTS_REQUESTED', 'DOCUMENT_UPLOADED', 'DOCUMENT_REVIEWED', 'SENT_EXTERNAL', 'RETURNED_EXTERNAL', 'COMMUNICATION_LOGGED', 'ACCESS_TOKEN_ISSUED', 'ACCESS_TOKEN_REVOKED', 'LIMIT_OVERRIDDEN');--> statement-breakpoint
CREATE TYPE "public"."transaction_status" AS ENUM('NEW', 'TRANSFERRED', 'IN_PROGRESS', 'WAITING_CITIZEN', 'DOCUMENTS_REVIEW', 'AT_EXTERNAL', 'REOPENED_REVIEW', 'COMPLETED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."upload_review_status" AS ENUM('PENDING', 'ACCEPTED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."upload_scan_status" AS ENUM('PENDING', 'CLEAN', 'BLOCKED', 'ERROR');--> statement-breakpoint
CREATE TYPE "public"."upload_source" AS ENUM('STAFF', 'CITIZEN_LINK');--> statement-breakpoint
CREATE TABLE "permissions" (
	"code" text PRIMARY KEY NOT NULL,
	"name_ar" text NOT NULL,
	"category" text NOT NULL,
	"description" text
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_code" text NOT NULL,
	"permission_code" text NOT NULL,
	"scope" "permission_scope" NOT NULL,
	CONSTRAINT "role_permissions_role_code_permission_code_pk" PRIMARY KEY("role_code","permission_code")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"code" text PRIMARY KEY NOT NULL,
	"name_ar" text NOT NULL,
	"description" text,
	"anchor" "role_anchor" NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	"impersonated_by" text,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"username" text NOT NULL,
	"display_username" text,
	"role" text NOT NULL,
	"banned" boolean DEFAULT false NOT NULL,
	"ban_reason" text,
	"ban_expires" timestamp with time zone,
	"department_id" uuid,
	"directorate_id" uuid,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"directorate_id" uuid NOT NULL,
	"name" text NOT NULL,
	"head_user_id" uuid,
	"is_single_window" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "departments_head_user_id_unique" UNIQUE("head_user_id"),
	CONSTRAINT "departments_directorate_name_unique" UNIQUE("directorate_id","name")
);
--> statement-breakpoint
CREATE TABLE "directorates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "directorates_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "citizens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" text NOT NULL,
	"full_name_normalized" text NOT NULL,
	"national_id" char(11) NOT NULL,
	"phone" text NOT NULL,
	"whatsapp_phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "citizens_national_id_unique" UNIQUE("national_id"),
	CONSTRAINT "citizens_national_id_format" CHECK ("citizens"."national_id" ~ '^[0-9]{11}$'),
	CONSTRAINT "citizens_phone_format" CHECK ("citizens"."phone" ~ '^09[0-9]{8}$'),
	CONSTRAINT "citizens_whatsapp_format" CHECK ("citizens"."whatsapp_phone" IS NULL OR "citizens"."whatsapp_phone" ~ '^09[0-9]{8}$'),
	CONSTRAINT "citizens_full_name_not_blank" CHECK (length(trim("citizens"."full_name")) > 0 AND length(trim("citizens"."full_name_normalized")) > 0)
);
--> statement-breakpoint
CREATE TABLE "transaction_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"target_days" integer NOT NULL,
	"initial_department_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_types_name_unique" UNIQUE("name"),
	CONSTRAINT "transaction_types_target_days_positive" CHECK ("transaction_types"."target_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "assignments_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"transaction_id" uuid NOT NULL,
	"visit_id" bigint NOT NULL,
	"user_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"assign_event_id" bigint NOT NULL,
	"receive_event_id" bigint,
	"end_event_id" bigint,
	CONSTRAINT "assignments_time_order" CHECK (("assignments"."received_at" IS NULL OR "assignments"."received_at" >= "assignments"."assigned_at")
          AND ("assignments"."ended_at" IS NULL OR "assignments"."ended_at" >= COALESCE("assignments"."received_at", "assignments"."assigned_at"))),
	CONSTRAINT "assignments_receive_consistency" CHECK (("assignments"."received_at" IS NULL) = ("assignments"."receive_event_id" IS NULL)),
	CONSTRAINT "assignments_end_consistency" CHECK (("assignments"."ended_at" IS NULL) = ("assignments"."end_event_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "department_visits" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "department_visits_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"transaction_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"visit_no" smallint DEFAULT 0 NOT NULL,
	"arrived_at" timestamp with time zone NOT NULL,
	"left_at" timestamp with time zone,
	"arrival_event_id" bigint NOT NULL,
	"departure_event_id" bigint,
	CONSTRAINT "department_visits_number_unique" UNIQUE("transaction_id","department_id","visit_no"),
	CONSTRAINT "department_visits_time_order" CHECK ("department_visits"."left_at" IS NULL OR "department_visits"."left_at" >= "department_visits"."arrived_at"),
	CONSTRAINT "department_visits_departure_consistency" CHECK (("department_visits"."left_at" IS NULL) = ("department_visits"."departure_event_id" IS NULL)),
	CONSTRAINT "department_visits_visit_positive" CHECK ("department_visits"."visit_no" > 0)
);
--> statement-breakpoint
CREATE TABLE "status_intervals" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "status_intervals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"transaction_id" uuid NOT NULL,
	"status" "transaction_status" NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"start_event_id" bigint NOT NULL,
	"end_event_id" bigint,
	CONSTRAINT "status_intervals_time_order" CHECK ("status_intervals"."ended_at" IS NULL OR "status_intervals"."ended_at" >= "status_intervals"."started_at"),
	CONSTRAINT "status_intervals_end_consistency" CHECK (("status_intervals"."ended_at" IS NULL) = ("status_intervals"."end_event_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "tracking_counters" (
	"year" smallint PRIMARY KEY NOT NULL,
	"last_value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "tracking_counters_non_negative" CHECK ("tracking_counters"."last_value" >= 0)
);
--> statement-breakpoint
CREATE TABLE "transaction_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "transaction_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"transaction_id" uuid NOT NULL,
	"type" "transaction_event_type" NOT NULL,
	"from_status" "transaction_status",
	"to_status" "transaction_status",
	"actor_type" "actor_type" NOT NULL,
	"actor_user_id" uuid,
	"actor_access_token_id" uuid,
	"actor_department_id" uuid,
	"from_department_id" uuid,
	"from_user_id" uuid,
	"to_department_id" uuid,
	"to_user_id" uuid,
	"note" text,
	"details" jsonb,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "transaction_events_actor_consistency" CHECK (("transaction_events"."actor_type" = 'USER' AND "transaction_events"."actor_user_id" IS NOT NULL AND "transaction_events"."actor_access_token_id" IS NULL)
          OR ("transaction_events"."actor_type" = 'CITIZEN' AND "transaction_events"."actor_user_id" IS NULL AND "transaction_events"."actor_access_token_id" IS NOT NULL)
          OR ("transaction_events"."actor_type" = 'SYSTEM' AND "transaction_events"."actor_user_id" IS NULL AND "transaction_events"."actor_access_token_id" IS NULL)),
	CONSTRAINT "transaction_events_reason_required" CHECK (NOT ("transaction_events"."type" IN ('REOPENED','REDIRECTED','LIMIT_OVERRIDDEN')
               OR ("transaction_events"."type" = 'STATUS_CHANGED' AND "transaction_events"."to_status" IN ('REJECTED','CANCELLED'))
               OR "transaction_events"."type" = 'NOTE_ADDED')
          OR ("transaction_events"."note" IS NOT NULL AND length(trim("transaction_events"."note")) > 0))
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tracking_no" text NOT NULL,
	"citizen_id" uuid NOT NULL,
	"submitter_citizen_id" uuid,
	"type_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"description" text,
	"notes" text,
	"target_days" integer NOT NULL,
	"status" "transaction_status" NOT NULL,
	"current_department_id" uuid,
	"current_user_id" uuid,
	"reopen_count" smallint DEFAULT 0 NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"limit_override_by" uuid,
	"limit_override_reason" text,
	"created_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"created_department_id" uuid NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_department_id" uuid,
	"close_reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_tracking_no_unique" UNIQUE("tracking_no"),
	CONSTRAINT "transactions_closed_consistency" CHECK (("transactions"."status" IN ('COMPLETED','REJECTED','CANCELLED'))
          = ("transactions"."closed_at" IS NOT NULL AND "transactions"."closed_by" IS NOT NULL
             AND "transactions"."closed_department_id" IS NOT NULL
             AND "transactions"."current_department_id" IS NULL AND "transactions"."current_user_id" IS NULL)),
	CONSTRAINT "transactions_open_has_department" CHECK ("transactions"."status" IN ('COMPLETED','REJECTED','CANCELLED') OR "transactions"."current_department_id" IS NOT NULL),
	CONSTRAINT "transactions_holder_user_required" CHECK ("transactions"."status" IN ('COMPLETED','REJECTED','CANCELLED') OR "transactions"."status" IN ('NEW','TRANSFERRED') OR "transactions"."current_user_id" IS NOT NULL),
	CONSTRAINT "transactions_close_reason_required" CHECK ("transactions"."status" NOT IN ('REJECTED','CANCELLED')
          OR ("transactions"."close_reason" IS NOT NULL AND length(trim("transactions"."close_reason")) > 0)),
	CONSTRAINT "transactions_limit_override_consistency" CHECK (("transactions"."limit_override_by" IS NULL AND "transactions"."limit_override_reason" IS NULL)
          OR ("transactions"."limit_override_by" IS NOT NULL AND length(trim("transactions"."limit_override_reason")) > 0)),
	CONSTRAINT "transactions_submitter_differs" CHECK ("transactions"."submitter_citizen_id" IS NULL OR "transactions"."submitter_citizen_id" <> "transactions"."citizen_id"),
	CONSTRAINT "transactions_target_days_positive" CHECK ("transactions"."target_days" > 0),
	CONSTRAINT "transactions_reopen_count_non_negative" CHECK ("transactions"."reopen_count" >= 0),
	CONSTRAINT "transactions_time_order" CHECK ("transactions"."last_event_at" >= "transactions"."created_at" AND ("transactions"."closed_at" IS NULL OR "transactions"."closed_at" >= "transactions"."created_at"))
);
--> statement-breakpoint
CREATE TABLE "citizen_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" "access_token_purpose" NOT NULL,
	"transaction_id" uuid NOT NULL,
	"citizen_id" uuid NOT NULL,
	"document_request_id" uuid,
	"token_hash" "bytea" NOT NULL,
	"issued_by" uuid NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"last_used_at" timestamp with time zone,
	"use_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "citizen_access_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "citizen_access_tokens_purpose_consistency" CHECK (("citizen_access_tokens"."purpose" = 'UPLOAD') = ("citizen_access_tokens"."document_request_id" IS NOT NULL)),
	CONSTRAINT "citizen_access_tokens_hash_length" CHECK (octet_length("citizen_access_tokens"."token_hash") = 32),
	CONSTRAINT "citizen_access_tokens_time_order" CHECK (("citizen_access_tokens"."expires_at" IS NULL OR "citizen_access_tokens"."expires_at" > "citizen_access_tokens"."issued_at")
          AND ("citizen_access_tokens"."revoked_at" IS NULL OR "citizen_access_tokens"."revoked_at" >= "citizen_access_tokens"."issued_at")),
	CONSTRAINT "citizen_access_tokens_revoke_consistency" CHECK (("citizen_access_tokens"."revoked_at" IS NULL) = ("citizen_access_tokens"."revoked_by" IS NULL)),
	CONSTRAINT "citizen_access_tokens_use_count" CHECK ("citizen_access_tokens"."use_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "document_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"status" "document_request_status" DEFAULT 'OPEN' NOT NULL,
	"message" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	CONSTRAINT "document_requests_closed_consistency" CHECK (("document_requests"."status" IN ('COMPLETED','CANCELLED')) = ("document_requests"."closed_at" IS NOT NULL)),
	CONSTRAINT "document_requests_message_not_blank" CHECK (length(trim("document_requests"."message")) > 0)
);
--> statement-breakpoint
CREATE TABLE "document_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"allowed_mime_types" text[] NOT NULL,
	"max_size_bytes" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_types_name_unique" UNIQUE("name"),
	CONSTRAINT "document_types_max_size_positive" CHECK ("document_types"."max_size_bytes" > 0),
	CONSTRAINT "document_types_mime_not_empty" CHECK (cardinality("document_types"."allowed_mime_types") > 0)
);
--> statement-breakpoint
CREATE TABLE "document_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requested_document_id" uuid NOT NULL,
	"source" "upload_source" NOT NULL,
	"uploaded_by_user_id" uuid,
	"access_token_id" uuid,
	"uploaded_at" timestamp with time zone NOT NULL,
	"storage_key" text NOT NULL,
	"original_filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" char(64) NOT NULL,
	"scan_status" "upload_scan_status" DEFAULT 'PENDING' NOT NULL,
	"review_status" "upload_review_status" DEFAULT 'PENDING' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	CONSTRAINT "document_uploads_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "document_uploads_source_consistency" CHECK (("document_uploads"."source" = 'STAFF' AND "document_uploads"."uploaded_by_user_id" IS NOT NULL AND "document_uploads"."access_token_id" IS NULL)
          OR ("document_uploads"."source" = 'CITIZEN_LINK' AND "document_uploads"."uploaded_by_user_id" IS NULL AND "document_uploads"."access_token_id" IS NOT NULL)),
	CONSTRAINT "document_uploads_size_positive" CHECK ("document_uploads"."size_bytes" > 0),
	CONSTRAINT "document_uploads_review_consistency" CHECK (("document_uploads"."review_status" = 'PENDING') = ("document_uploads"."reviewed_at" IS NULL AND "document_uploads"."reviewed_by" IS NULL)),
	CONSTRAINT "document_uploads_rejection_reason" CHECK ("document_uploads"."review_status" <> 'REJECTED'
          OR ("document_uploads"."rejection_reason" IS NOT NULL AND length(trim("document_uploads"."rejection_reason")) > 0)),
	CONSTRAINT "document_uploads_time_order" CHECK ("document_uploads"."reviewed_at" IS NULL OR "document_uploads"."reviewed_at" >= "document_uploads"."uploaded_at")
);
--> statement-breakpoint
CREATE TABLE "requested_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"document_type_id" uuid,
	"title_snapshot" text NOT NULL,
	"is_mandatory" boolean NOT NULL,
	"status" "requested_document_status" DEFAULT 'PENDING' NOT NULL,
	CONSTRAINT "requested_documents_title_not_blank" CHECK (length(trim("requested_documents"."title_snapshot")) > 0)
);
--> statement-breakpoint
CREATE TABLE "type_requirements" (
	"transaction_type_id" uuid NOT NULL,
	"document_type_id" uuid NOT NULL,
	"is_mandatory" boolean DEFAULT true NOT NULL,
	"notes" text,
	"sort_order" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "type_requirements_transaction_type_id_document_type_id_pk" PRIMARY KEY("transaction_type_id","document_type_id")
);
--> statement-breakpoint
CREATE TABLE "external_entities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text,
	"contact_info" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "external_entities_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "external_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"external_entity_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"reference_no" text,
	"location" text,
	"internal_owner_id" uuid NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"sent_by" uuid NOT NULL,
	"send_event_id" bigint NOT NULL,
	"returned_at" timestamp with time zone,
	"returned_by" uuid,
	"return_note" text,
	"return_event_id" bigint,
	CONSTRAINT "external_transfers_reason_not_blank" CHECK (length(trim("external_transfers"."reason")) > 0),
	CONSTRAINT "external_transfers_return_consistency" CHECK (("external_transfers"."returned_at" IS NULL) = ("external_transfers"."returned_by" IS NULL)
          AND ("external_transfers"."returned_at" IS NULL) = ("external_transfers"."return_event_id" IS NULL)),
	CONSTRAINT "external_transfers_time_order" CHECK ("external_transfers"."returned_at" IS NULL OR "external_transfers"."returned_at" >= "external_transfers"."sent_at")
);
--> statement-breakpoint
CREATE TABLE "daily_transaction_counters" (
	"citizen_id" uuid NOT NULL,
	"local_date" date NOT NULL,
	"role" "counter_role" NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "daily_transaction_counters_citizen_id_local_date_role_pk" PRIMARY KEY("citizen_id","local_date","role"),
	CONSTRAINT "daily_transaction_counters_non_negative" CHECK ("daily_transaction_counters"."count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "communications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"channel" "communication_channel" NOT NULL,
	"outcome" "communication_outcome" NOT NULL,
	"contact_value" text,
	"note" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"event_id" bigint,
	CONSTRAINT "communications_time_order" CHECK ("communications"."occurred_at" <= "communications"."recorded_at" + interval '1 minute')
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"transaction_id" uuid,
	"event_id" bigint,
	"payload" jsonb,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notifications_dedupe_key_unique" UNIQUE("dedupe_key"),
	CONSTRAINT "notifications_time_order" CHECK ("notifications"."read_at" IS NULL OR "notifications"."read_at" >= "notifications"."created_at")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"description" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_code_roles_code_fk" FOREIGN KEY ("role_code") REFERENCES "public"."roles"("code") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_code_permissions_code_fk" FOREIGN KEY ("permission_code") REFERENCES "public"."permissions"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_roles_code_fk" FOREIGN KEY ("role") REFERENCES "public"."roles"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_directorate_id_directorates_id_fk" FOREIGN KEY ("directorate_id") REFERENCES "public"."directorates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_directorate_id_directorates_id_fk" FOREIGN KEY ("directorate_id") REFERENCES "public"."directorates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_head_user_id_users_id_fk" FOREIGN KEY ("head_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizens" ADD CONSTRAINT "citizens_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizens" ADD CONSTRAINT "citizens_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_types" ADD CONSTRAINT "transaction_types_initial_department_id_departments_id_fk" FOREIGN KEY ("initial_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_visit_id_department_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."department_visits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_assign_event_id_transaction_events_id_fk" FOREIGN KEY ("assign_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_receive_event_id_transaction_events_id_fk" FOREIGN KEY ("receive_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_end_event_id_transaction_events_id_fk" FOREIGN KEY ("end_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_visits" ADD CONSTRAINT "department_visits_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_visits" ADD CONSTRAINT "department_visits_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_visits" ADD CONSTRAINT "department_visits_arrival_event_id_transaction_events_id_fk" FOREIGN KEY ("arrival_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "department_visits" ADD CONSTRAINT "department_visits_departure_event_id_transaction_events_id_fk" FOREIGN KEY ("departure_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_intervals" ADD CONSTRAINT "status_intervals_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_intervals" ADD CONSTRAINT "status_intervals_start_event_id_transaction_events_id_fk" FOREIGN KEY ("start_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_intervals" ADD CONSTRAINT "status_intervals_end_event_id_transaction_events_id_fk" FOREIGN KEY ("end_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_actor_access_token_id_citizen_access_tokens_id_fk" FOREIGN KEY ("actor_access_token_id") REFERENCES "public"."citizen_access_tokens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_actor_department_id_departments_id_fk" FOREIGN KEY ("actor_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_from_department_id_departments_id_fk" FOREIGN KEY ("from_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_to_department_id_departments_id_fk" FOREIGN KEY ("to_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transaction_events" ADD CONSTRAINT "transaction_events_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_citizen_id_citizens_id_fk" FOREIGN KEY ("citizen_id") REFERENCES "public"."citizens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_submitter_citizen_id_citizens_id_fk" FOREIGN KEY ("submitter_citizen_id") REFERENCES "public"."citizens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_type_id_transaction_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."transaction_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_current_department_id_departments_id_fk" FOREIGN KEY ("current_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_current_user_id_users_id_fk" FOREIGN KEY ("current_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_limit_override_by_users_id_fk" FOREIGN KEY ("limit_override_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_created_department_id_departments_id_fk" FOREIGN KEY ("created_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_closed_department_id_departments_id_fk" FOREIGN KEY ("closed_department_id") REFERENCES "public"."departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_access_tokens" ADD CONSTRAINT "citizen_access_tokens_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_access_tokens" ADD CONSTRAINT "citizen_access_tokens_citizen_id_citizens_id_fk" FOREIGN KEY ("citizen_id") REFERENCES "public"."citizens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_access_tokens" ADD CONSTRAINT "citizen_access_tokens_document_request_id_document_requests_id_fk" FOREIGN KEY ("document_request_id") REFERENCES "public"."document_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_access_tokens" ADD CONSTRAINT "citizen_access_tokens_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "citizen_access_tokens" ADD CONSTRAINT "citizen_access_tokens_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_requests" ADD CONSTRAINT "document_requests_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_uploads" ADD CONSTRAINT "document_uploads_requested_document_id_requested_documents_id_fk" FOREIGN KEY ("requested_document_id") REFERENCES "public"."requested_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_uploads" ADD CONSTRAINT "document_uploads_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_uploads" ADD CONSTRAINT "document_uploads_access_token_id_citizen_access_tokens_id_fk" FOREIGN KEY ("access_token_id") REFERENCES "public"."citizen_access_tokens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_uploads" ADD CONSTRAINT "document_uploads_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requested_documents" ADD CONSTRAINT "requested_documents_request_id_document_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."document_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requested_documents" ADD CONSTRAINT "requested_documents_document_type_id_document_types_id_fk" FOREIGN KEY ("document_type_id") REFERENCES "public"."document_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "type_requirements" ADD CONSTRAINT "type_requirements_transaction_type_id_transaction_types_id_fk" FOREIGN KEY ("transaction_type_id") REFERENCES "public"."transaction_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "type_requirements" ADD CONSTRAINT "type_requirements_document_type_id_document_types_id_fk" FOREIGN KEY ("document_type_id") REFERENCES "public"."document_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_external_entity_id_external_entities_id_fk" FOREIGN KEY ("external_entity_id") REFERENCES "public"."external_entities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_internal_owner_id_users_id_fk" FOREIGN KEY ("internal_owner_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_send_event_id_transaction_events_id_fk" FOREIGN KEY ("send_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_returned_by_users_id_fk" FOREIGN KEY ("returned_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_transfers" ADD CONSTRAINT "external_transfers_return_event_id_transaction_events_id_fk" FOREIGN KEY ("return_event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_transaction_counters" ADD CONSTRAINT "daily_transaction_counters_citizen_id_citizens_id_fk" FOREIGN KEY ("citizen_id") REFERENCES "public"."citizens"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communications" ADD CONSTRAINT "communications_event_id_transaction_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_event_id_transaction_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."transaction_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_userId_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_userId_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "users_department_id_idx" ON "users" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "users_directorate_id_idx" ON "users" USING btree ("directorate_id");--> statement-breakpoint
CREATE INDEX "users_role_idx" ON "users" USING btree ("role");--> statement-breakpoint
CREATE INDEX "verifications_identifier_idx" ON "verifications" USING btree ("identifier");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_single_window_unique" ON "departments" USING btree ("is_single_window") WHERE "departments"."is_single_window" = true;--> statement-breakpoint
CREATE INDEX "departments_directorate_id_idx" ON "departments" USING btree ("directorate_id");--> statement-breakpoint
CREATE INDEX "citizens_full_name_trgm_idx" ON "citizens" USING gin ("full_name_normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "citizens_phone_idx" ON "citizens" USING btree ("phone");--> statement-breakpoint
CREATE UNIQUE INDEX "assignments_one_open_per_transaction" ON "assignments" USING btree ("transaction_id") WHERE "assignments"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "assignments_visit_idx" ON "assignments" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "assignments_user_idx" ON "assignments" USING btree ("user_id","assigned_at");--> statement-breakpoint
CREATE INDEX "assignments_transaction_idx" ON "assignments" USING btree ("transaction_id","assigned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "department_visits_one_open_per_transaction" ON "department_visits" USING btree ("transaction_id") WHERE "department_visits"."left_at" IS NULL;--> statement-breakpoint
CREATE INDEX "department_visits_transaction_idx" ON "department_visits" USING btree ("transaction_id","arrived_at");--> statement-breakpoint
CREATE INDEX "department_visits_department_idx" ON "department_visits" USING btree ("department_id","arrived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "status_intervals_one_open_per_transaction" ON "status_intervals" USING btree ("transaction_id") WHERE "status_intervals"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "status_intervals_transaction_idx" ON "status_intervals" USING btree ("transaction_id","started_at");--> statement-breakpoint
CREATE INDEX "status_intervals_status_idx" ON "status_intervals" USING btree ("status","started_at");--> statement-breakpoint
CREATE INDEX "transaction_events_transaction_idx" ON "transaction_events" USING btree ("transaction_id","id");--> statement-breakpoint
CREATE INDEX "transaction_events_actor_idx" ON "transaction_events" USING btree ("actor_user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "transactions_status_idx" ON "transactions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "transactions_current_user_idx" ON "transactions" USING btree ("current_user_id","status");--> statement-breakpoint
CREATE INDEX "transactions_current_department_idx" ON "transactions" USING btree ("current_department_id","status");--> statement-breakpoint
CREATE INDEX "transactions_citizen_idx" ON "transactions" USING btree ("citizen_id","created_at");--> statement-breakpoint
CREATE INDEX "transactions_type_created_idx" ON "transactions" USING btree ("type_id","created_at");--> statement-breakpoint
CREATE INDEX "transactions_created_at_idx" ON "transactions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "transactions_closed_at_idx" ON "transactions" USING btree ("closed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "citizen_access_tokens_one_live_tracking" ON "citizen_access_tokens" USING btree ("transaction_id") WHERE "citizen_access_tokens"."purpose" = 'TRACKING' AND "citizen_access_tokens"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "citizen_access_tokens_transaction_idx" ON "citizen_access_tokens" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "document_requests_transaction_idx" ON "document_requests" USING btree ("transaction_id","requested_at");--> statement-breakpoint
CREATE INDEX "document_uploads_item_idx" ON "document_uploads" USING btree ("requested_document_id","uploaded_at");--> statement-breakpoint
CREATE INDEX "requested_documents_request_idx" ON "requested_documents" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "external_transfers_one_open_per_transaction" ON "external_transfers" USING btree ("transaction_id") WHERE "external_transfers"."returned_at" IS NULL;--> statement-breakpoint
CREATE INDEX "external_transfers_transaction_idx" ON "external_transfers" USING btree ("transaction_id","sent_at");--> statement-breakpoint
CREATE INDEX "external_transfers_entity_idx" ON "external_transfers" USING btree ("external_entity_id","sent_at");--> statement-breakpoint
CREATE INDEX "communications_transaction_idx" ON "communications" USING btree ("transaction_id","occurred_at");--> statement-breakpoint
CREATE INDEX "notifications_recipient_unread_idx" ON "notifications" USING btree ("recipient_user_id","created_at") WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_actor_idx" ON "audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs" USING btree ("created_at");