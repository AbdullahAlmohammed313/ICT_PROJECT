-- Guards for users, roles and departments (CORE-02, CORE-06).

-- 1) A user's role anchor decides which unit they must belong to, and new
--    role assignments must use an active role.
CREATE OR REPLACE FUNCTION users_validate_role() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  r roles%ROWTYPE;
BEGIN
  SELECT * INTO r FROM roles WHERE code = NEW.role;
  IF (TG_OP = 'INSERT' OR NEW.role IS DISTINCT FROM OLD.role) AND NOT r.is_active THEN
    RAISE EXCEPTION 'role % is inactive', NEW.role USING ERRCODE = 'check_violation';
  END IF;
  IF r.anchor = 'DEPARTMENT' AND NEW.department_id IS NULL THEN
    RAISE EXCEPTION 'role % requires a department', NEW.role USING ERRCODE = 'check_violation';
  END IF;
  IF r.anchor = 'DIRECTORATE' AND NEW.directorate_id IS NULL THEN
    RAISE EXCEPTION 'role % requires a directorate', NEW.role USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_validate_role
  BEFORE INSERT OR UPDATE OF role, department_id, directorate_id ON users
  FOR EACH ROW EXECUTE FUNCTION users_validate_role();
--> statement-breakpoint

-- 2) A user who holds open transactions or heads a department cannot be
--    disabled or moved to another department until reassigned.
CREATE OR REPLACE FUNCTION users_protect_responsibilities() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.banned AND NOT OLD.banned)
     OR NEW.department_id IS DISTINCT FROM OLD.department_id THEN
    IF EXISTS (SELECT 1 FROM assignments WHERE user_id = NEW.id AND ended_at IS NULL) THEN
      RAISE EXCEPTION 'user % holds open transactions; reassign them first', NEW.username
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM departments WHERE head_user_id = NEW.id) THEN
      RAISE EXCEPTION 'user % is a department head; appoint another head first', NEW.username
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_protect_responsibilities
  BEFORE UPDATE OF banned, department_id ON users
  FOR EACH ROW EXECUTE FUNCTION users_protect_responsibilities();
--> statement-breakpoint

-- 3) There is always at least one active user who can manage users (scope ALL).
CREATE OR REPLACE FUNCTION users_keep_last_admin() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM users u
    JOIN role_permissions rp ON rp.role_code = u.role
    WHERE NOT u.banned
      AND rp.permission_code = 'user.manage'
      AND rp.scope = 'ALL'
  ) THEN
    RAISE EXCEPTION 'cannot disable or demote the last active administrator'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER users_keep_last_admin
  AFTER UPDATE OF banned, role ON users DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION users_keep_last_admin();
--> statement-breakpoint

-- 4) A department head must be an active member of that department.
CREATE OR REPLACE FUNCTION departments_validate_head() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  u_dept uuid;
  u_banned boolean;
BEGIN
  IF NEW.head_user_id IS NOT NULL THEN
    SELECT department_id, banned INTO u_dept, u_banned FROM users WHERE id = NEW.head_user_id;
    IF u_dept IS DISTINCT FROM NEW.id OR u_banned THEN
      RAISE EXCEPTION 'department head must be an active member of the department'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER departments_validate_head
  BEFORE INSERT OR UPDATE OF head_user_id ON departments
  FOR EACH ROW EXECUTE FUNCTION departments_validate_head();
--> statement-breakpoint

-- 5) A department holding open transactions cannot be deactivated.
CREATE OR REPLACE FUNCTION departments_protect_open_work() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active
     AND EXISTS (SELECT 1 FROM department_visits WHERE department_id = NEW.id AND left_at IS NULL) THEN
    RAISE EXCEPTION 'department holds open transactions; move them first'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER departments_protect_open_work
  BEFORE UPDATE OF is_active ON departments
  FOR EACH ROW EXECUTE FUNCTION departments_protect_open_work();
