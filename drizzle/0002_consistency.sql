-- Cross-table rules for the transaction core (ERD sections 5 and 7).
-- Plain CHECKs cannot see other tables, so these use triggers. The invariant
-- check is a DEFERRED constraint trigger: it runs at COMMIT, after the action
-- has written all its rows, and rolls the whole action back if anything is off.

-- 1) Status intervals never overlap within a transaction.
ALTER TABLE status_intervals
  ADD CONSTRAINT status_intervals_no_overlap
  EXCLUDE USING gist (
    transaction_id WITH =,
    tstzrange(started_at, COALESCE(ended_at, 'infinity'::timestamptz), '[)') WITH &&
  );
--> statement-breakpoint

-- 2) visit_no is computed by the database: max + 1 for (transaction, department).
CREATE OR REPLACE FUNCTION department_visits_set_visit_no() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  SELECT COALESCE(MAX(visit_no), 0) + 1 INTO NEW.visit_no
  FROM department_visits
  WHERE transaction_id = NEW.transaction_id
    AND department_id = NEW.department_id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER department_visits_visit_no
  BEFORE INSERT ON department_visits
  FOR EACH ROW EXECUTE FUNCTION department_visits_set_visit_no();
--> statement-breakpoint

-- 3) A new assignment must target an open visit of the same transaction and an
--    active user who belongs to that visit's department (checked at insert
--    time only, so later moves never rewrite history).
CREATE OR REPLACE FUNCTION assignments_validate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v department_visits%ROWTYPE;
  u_dept uuid;
  u_banned boolean;
BEGIN
  SELECT * INTO v FROM department_visits WHERE id = NEW.visit_id;
  IF v.transaction_id <> NEW.transaction_id THEN
    RAISE EXCEPTION 'assignment transaction does not match its visit'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v.left_at IS NOT NULL THEN
    RAISE EXCEPTION 'cannot assign inside a closed visit'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT department_id, banned INTO u_dept, u_banned FROM users WHERE id = NEW.user_id;
  IF u_banned THEN
    RAISE EXCEPTION 'cannot assign to a disabled user'
      USING ERRCODE = 'check_violation';
  END IF;
  IF u_dept IS DISTINCT FROM v.department_id THEN
    RAISE EXCEPTION 'user does not belong to the visit department'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER assignments_validate
  BEFORE INSERT ON assignments
  FOR EACH ROW EXECUTE FUNCTION assignments_validate();
--> statement-breakpoint

-- 4) Event time never goes backwards within a transaction.
CREATE OR REPLACE FUNCTION transaction_events_monotonic() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  last_at timestamptz;
BEGIN
  SELECT MAX(occurred_at) INTO last_at
  FROM transaction_events WHERE transaction_id = NEW.transaction_id;
  IF last_at IS NOT NULL AND NEW.occurred_at < last_at THEN
    RAISE EXCEPTION 'event time % is before the previous event %', NEW.occurred_at, last_at
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER transaction_events_monotonic
  BEFORE INSERT ON transaction_events
  FOR EACH ROW EXECUTE FUNCTION transaction_events_monotonic();
--> statement-breakpoint

-- 5) Invariants checked at COMMIT for every touched transaction.
CREATE OR REPLACE FUNCTION check_transaction_invariants(p_tx uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  t transactions%ROWTYPE;
  is_closed boolean;
  i_count int; i_status transaction_status;
  v_count int; v_id bigint; v_dept uuid;
  a_count int; a_user uuid; a_visit bigint; a_received timestamptz;
  x_count int;
  last_event timestamptz;
BEGIN
  SELECT * INTO t FROM transactions WHERE id = p_tx;
  IF NOT FOUND THEN RETURN; END IF;

  IF t.status = 'NEW' THEN
    RAISE EXCEPTION 'transaction %: NEW is momentary and cannot be committed', t.tracking_no
      USING ERRCODE = 'check_violation';
  END IF;
  is_closed := t.status IN ('COMPLETED', 'REJECTED', 'CANCELLED');

  -- exactly one open status interval, equal to the current status
  SELECT COUNT(*), (array_agg(status))[1] INTO i_count, i_status
  FROM status_intervals WHERE transaction_id = p_tx AND ended_at IS NULL;
  IF i_count <> 1 OR i_status <> t.status THEN
    RAISE EXCEPTION 'transaction %: open status interval (% rows, %) does not match status %',
      t.tracking_no, i_count, i_status, t.status USING ERRCODE = 'check_violation';
  END IF;

  SELECT COUNT(*), (array_agg(id))[1], (array_agg(department_id))[1]
    INTO v_count, v_id, v_dept
  FROM department_visits WHERE transaction_id = p_tx AND left_at IS NULL;

  SELECT COUNT(*), (array_agg(user_id))[1], (array_agg(visit_id))[1], (array_agg(received_at))[1]
    INTO a_count, a_user, a_visit, a_received
  FROM assignments WHERE transaction_id = p_tx AND ended_at IS NULL;

  IF is_closed THEN
    IF v_count <> 0 OR a_count <> 0 THEN
      RAISE EXCEPTION 'transaction %: closed but still has an open visit or assignment', t.tracking_no
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF v_count <> 1 OR v_dept <> t.current_department_id THEN
      RAISE EXCEPTION 'transaction %: open visit does not match current department', t.tracking_no
        USING ERRCODE = 'check_violation';
    END IF;
    IF t.current_user_id IS NULL THEN
      IF a_count <> 0 THEN
        RAISE EXCEPTION 'transaction %: waiting for assignment but has an open assignment', t.tracking_no
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      IF a_count <> 1 OR a_user <> t.current_user_id OR a_visit <> v_id THEN
        RAISE EXCEPTION 'transaction %: open assignment does not match current user', t.tracking_no
          USING ERRCODE = 'check_violation';
      END IF;
      IF (t.status = 'TRANSFERRED') <> (a_received IS NULL) THEN
        RAISE EXCEPTION 'transaction %: status % does not match receipt state', t.tracking_no, t.status
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  SELECT COUNT(*) INTO x_count
  FROM external_transfers WHERE transaction_id = p_tx AND returned_at IS NULL;
  IF (t.status = 'AT_EXTERNAL') <> (x_count = 1) THEN
    RAISE EXCEPTION 'transaction %: AT_EXTERNAL must match exactly one open external transfer', t.tracking_no
      USING ERRCODE = 'check_violation';
  END IF;

  -- status intervals start at creation and are contiguous (no gaps)
  IF EXISTS (
    SELECT 1 FROM (
      SELECT started_at,
             LAG(ended_at) OVER (ORDER BY started_at, id) AS prev_end,
             ROW_NUMBER() OVER (ORDER BY started_at, id) AS n
      FROM status_intervals WHERE transaction_id = p_tx
    ) s
    WHERE (s.n = 1 AND s.started_at <> t.created_at)
       OR (s.n > 1 AND s.started_at IS DISTINCT FROM s.prev_end)
  ) THEN
    RAISE EXCEPTION 'transaction %: status intervals must start at creation and be contiguous', t.tracking_no
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT MAX(occurred_at) INTO last_event
  FROM transaction_events WHERE transaction_id = p_tx;
  IF last_event IS NULL OR t.last_event_at <> last_event THEN
    RAISE EXCEPTION 'transaction %: last_event_at must equal the latest event time', t.tracking_no
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION tg_check_transaction_invariants() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_transaction_invariants((to_jsonb(NEW) ->> TG_ARGV[0])::uuid);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER transactions_invariants
  AFTER INSERT OR UPDATE ON transactions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tg_check_transaction_invariants('id');
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER transaction_events_invariants
  AFTER INSERT ON transaction_events DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tg_check_transaction_invariants('transaction_id');
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER department_visits_invariants
  AFTER INSERT OR UPDATE ON department_visits DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tg_check_transaction_invariants('transaction_id');
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER assignments_invariants
  AFTER INSERT OR UPDATE ON assignments DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tg_check_transaction_invariants('transaction_id');
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER status_intervals_invariants
  AFTER INSERT OR UPDATE ON status_intervals DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tg_check_transaction_invariants('transaction_id');
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER external_transfers_invariants
  AFTER INSERT OR UPDATE ON external_transfers DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tg_check_transaction_invariants('transaction_id');
