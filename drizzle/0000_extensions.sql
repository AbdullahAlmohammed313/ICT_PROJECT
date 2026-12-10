-- Must run before the project tables.
-- pg_trgm: partial Arabic name search. btree_gist: EXCLUDE constraint on status_intervals.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS btree_gist;
