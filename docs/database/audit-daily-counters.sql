-- Owner-only diagnostic; run on an isolated/restored database before release.
-- Read only, no repair. Compare the current Damascus day's OWNER/SUBMITTER ledger.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
WITH day_bounds AS (
  SELECT (transaction_timestamp() AT TIME ZONE 'Asia/Damascus')::date AS day
), ledger AS (
  SELECT t.citizen_id, d.day AS local_date, 'OWNER'::text AS role, count(*) AS actual
  FROM transactions t CROSS JOIN day_bounds d
  WHERE t.created_at >= (d.day::timestamp AT TIME ZONE 'Asia/Damascus')
    AND t.created_at < ((d.day + 1)::timestamp AT TIME ZONE 'Asia/Damascus')
  GROUP BY t.citizen_id,d.day
  UNION ALL
  SELECT t.submitter_citizen_id, d.day, 'SUBMITTER'::text, count(*)
  FROM transactions t CROSS JOIN day_bounds d
  WHERE t.submitter_citizen_id IS NOT NULL
    AND t.created_at >= (d.day::timestamp AT TIME ZONE 'Asia/Damascus')
    AND t.created_at < ((d.day + 1)::timestamp AT TIME ZONE 'Asia/Damascus')
  GROUP BY t.submitter_citizen_id,d.day
), counters AS (
  SELECT c.citizen_id,c.local_date,c.role::text AS role,c.count AS recorded
  FROM daily_transaction_counters c CROSS JOIN day_bounds d WHERE c.local_date=d.day
)
SELECT coalesce(l.citizen_id,c.citizen_id) AS citizen_id,
       coalesce(l.local_date,c.local_date) AS local_date,
       coalesce(l.role,c.role) AS role,
       coalesce(l.actual,0) AS actual,coalesce(c.recorded,0) AS recorded
FROM ledger l FULL JOIN counters c USING(citizen_id,local_date,role)
WHERE coalesce(l.actual,0)<>coalesce(c.recorded,0)
ORDER BY local_date,role,citizen_id;
ROLLBACK;
