-- 058: Add advisory lock to update_strongholds to prevent double-increment
-- on cron overlap (mirrors the run_passive_tick_safe pattern from 055).

CREATE OR REPLACE FUNCTION update_strongholds_safe()
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF NOT pg_try_advisory_lock(1002) THEN
    RAISE NOTICE 'update_strongholds already running, skipping';
    RETURN;
  END IF;
  BEGIN
    PERFORM update_strongholds();
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_advisory_unlock(1002);
    RAISE;
  END;
  PERFORM pg_advisory_unlock(1002);
END;
$$;

SELECT cron.unschedule('update-strongholds');
SELECT cron.schedule('update-strongholds', '0 * * * *', 'SELECT update_strongholds_safe()');
