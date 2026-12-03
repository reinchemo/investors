-- Cap table timestamp precision and as-of reconstruction.
-- Existing rows are deliberately NOT backfilled: their exact event time is unknown.
ALTER TABLE public.share_transactions
  ADD COLUMN IF NOT EXISTS effective_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_share_transaction_effective_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.effective_at IS NULL THEN
    NEW.effective_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_share_transactions_effective_at ON public.share_transactions;
CREATE TRIGGER trg_share_transactions_effective_at
BEFORE INSERT ON public.share_transactions
FOR EACH ROW EXECUTE FUNCTION public.set_share_transaction_effective_at();

CREATE INDEX IF NOT EXISTS idx_share_transactions_effective_at
  ON public.share_transactions (investor_id, effective_at DESC);

DROP FUNCTION IF EXISTS public.get_ownership_as_of(timestamptz);

CREATE FUNCTION public.get_ownership_as_of(p_timestamp timestamptz)
RETURNS TABLE (
  holder_name varchar,
  equity_ksh numeric,
  ownership_pct numeric,
  is_virtual boolean,
  total_equity_ksh numeric,
  time_precision text
)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_equity numeric := 0;
  v_virtual_equity numeric := 0;
  v_virtual_snapshot_at timestamptz;
BEGIN
  IF p_timestamp < '2026-03-01 00:00:00+03'::timestamptz THEN RETURN; END IF;

  IF p_timestamp >= '2026-03-01 00:00:00+03'::timestamptz
     AND p_timestamp < '2026-06-01 00:00:00+03'::timestamptz THEN
    RETURN QUERY
      SELECT 'Brian Toly'::varchar, 626361::numeric, 43.36::numeric, FALSE, 1444718::numeric, 'date-only'::text
      UNION ALL SELECT 'Sam Musembi'::varchar, 390778::numeric, 27.05::numeric, FALSE, 1444718::numeric, 'date-only'::text
      UNION ALL SELECT 'Richard Isika'::varchar, 290202::numeric, 20.09::numeric, FALSE, 1444718::numeric, 'date-only'::text
      UNION ALL SELECT 'Shyla'::varchar, 87377::numeric, 6.05::numeric, FALSE, 1444718::numeric, 'date-only'::text
      UNION ALL SELECT 'Elvis Echwa'::varchar, 50000::numeric, 3.46::numeric, FALSE, 1444718::numeric, 'date-only'::text
      UNION ALL SELECT 'STARLINK LLC VIRTUAL'::varchar, 0::numeric, 0::numeric, TRUE, 1444718::numeric, 'snapshot'::text;
    RETURN;
  END IF;

  SELECT ves.equity_ksh, ves.as_of_timestamp
    INTO v_virtual_equity, v_virtual_snapshot_at
  FROM public.virtual_equity_snapshots ves
  WHERE ves.as_of_timestamp <= p_timestamp
  ORDER BY ves.as_of_timestamp DESC LIMIT 1;
  v_virtual_equity := COALESCE(v_virtual_equity, 0);

  WITH real_holders AS (
    SELECT i.id, i.name::varchar AS holder_name,
      COALESCE(SUM(st.delta), 0)::numeric AS equity_ksh
    FROM public.investors i
    LEFT JOIN public.share_transactions st
      ON st.investor_id = i.id
     AND (
       (st.effective_at IS NOT NULL AND st.effective_at <= p_timestamp)
       OR (st.effective_at IS NULL AND
           p_timestamp >= ((st.date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'))
     )
    GROUP BY i.id, i.name
    HAVING COALESCE(SUM(st.delta), 0) > 0
  )
  SELECT COALESCE(SUM(rh.equity_ksh), 0) + v_virtual_equity
    INTO v_total_equity FROM real_holders rh;

  RETURN QUERY
  WITH real_holders AS (
    SELECT i.id, i.name::varchar AS holder_name,
      COALESCE(SUM(st.delta), 0)::numeric AS equity_ksh,
      (array_agg(st.effective_at ORDER BY
        COALESCE(st.effective_at, ((st.date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi')) DESC,
        st.id DESC))[1] AS latest_effective_at,
      (array_agg(st.effective_at IS NULL ORDER BY
        COALESCE(st.effective_at, ((st.date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi')) DESC,
        st.id DESC))[1] AS latest_is_date_only
    FROM public.investors i
    LEFT JOIN public.share_transactions st
      ON st.investor_id = i.id
     AND (
       (st.effective_at IS NOT NULL AND st.effective_at <= p_timestamp)
       OR (st.effective_at IS NULL AND
           p_timestamp >= ((st.date + 1)::timestamp AT TIME ZONE 'Africa/Nairobi'))
     )
    GROUP BY i.id, i.name
    HAVING COALESCE(SUM(st.delta), 0) > 0
  )
  SELECT rh.holder_name, rh.equity_ksh,
    CASE WHEN v_total_equity > 0 THEN ROUND(rh.equity_ksh / v_total_equity * 100, 2) ELSE 0 END,
    FALSE, v_total_equity,
    CASE WHEN rh.latest_is_date_only THEN 'date-only' ELSE 'second' END
  FROM real_holders rh
  UNION ALL
  SELECT 'STARLINK LLC VIRTUAL'::varchar, v_virtual_equity,
    CASE WHEN v_total_equity > 0 THEN ROUND(v_virtual_equity / v_total_equity * 100, 2) ELSE 0 END,
    TRUE, v_total_equity,
    CASE WHEN v_virtual_snapshot_at IS NULL THEN 'unavailable' ELSE 'snapshot' END;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_ownership_as_of(timestamptz) TO authenticated;
