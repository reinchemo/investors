-- Runtime integration for configurable funding terms.
-- Existing signed commitments retain their frozen terms_snapshot; only new contracts
-- created after this migration receive the expanded calculation and schedule metadata.

CREATE OR REPLACE FUNCTION public.funding_calculate_return(
  p_principal numeric,
  p_terms jsonb,
  p_legacy_rate numeric,
  p_legacy_days integer,
  p_legacy_return_type text,
  p_legacy_basis text,
  p_legacy_tax numeric,
  p_legacy_deductions jsonb
) RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_terms jsonb := COALESCE(p_terms, '{}'::jsonb);
  v_config jsonb := COALESCE(p_terms->'configuration_snapshot', '{}'::jsonb);
  v_rate numeric := COALESCE(NULLIF(v_terms->>'return_rate','')::numeric, p_legacy_rate, 0);
  v_days numeric := COALESCE(NULLIF(v_terms->>'accrual_days','')::numeric, NULLIF(v_terms->>'term_days','')::numeric, p_legacy_days, 0);
  v_type text := COALESCE(v_terms->>'return_type', p_legacy_return_type, 'fixed_total_period');
  v_basis text := COALESCE(v_terms->>'day_count_basis', p_legacy_basis, 'actual_365');
  v_denominator numeric := CASE WHEN v_basis IN ('actual_360','30_360') THEN 360 ELSE 365 END;
  v_gross numeric := 0;
  v_general_tax numeric := 0;
  v_withholding numeric := 0;
  v_charges numeric := 0;
  v_net numeric := 0;
  v_items jsonb := COALESCE(v_terms->'other_deductions', v_config->'taxes'->'other_charges', p_legacy_deductions, '[]'::jsonb);
  v_item jsonb;
  v_rounding text := CASE WHEN COALESCE(p_terms, '{}'::jsonb) ? 'accrual_days'
    THEN COALESCE(v_config->'earnings_display'->>'rounding', 'nearest_shilling')
    ELSE 'nearest_cent' END;
BEGIN
  IF COALESCE(p_principal,0) < 0 OR v_rate < 0 OR v_days < 0 THEN
    RAISE EXCEPTION 'Funding calculation inputs cannot be negative';
  END IF;

  IF v_type = 'annualised_simple' THEN
    v_gross := COALESCE(p_principal,0) * v_rate / 100 * v_days / v_denominator;
  ELSE
    v_gross := COALESCE(p_principal,0) * v_rate / 100;
  END IF;

  v_general_tax := v_gross * COALESCE(NULLIF(v_terms->>'tax_rate','')::numeric, p_legacy_tax, 0) / 100;
  v_withholding := v_gross * COALESCE(NULLIF(v_terms->>'withholding_tax_rate','')::numeric, 0) / 100;

  IF jsonb_typeof(v_items) = 'array' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_items)
    LOOP
      IF COALESCE(v_item->>'type','percentage') = 'fixed' THEN
        v_charges := v_charges + COALESCE(NULLIF(v_item->>'amount','')::numeric,0);
      ELSE
        v_charges := v_charges + v_gross * COALESCE(NULLIF(v_item->>'rate','')::numeric,NULLIF(v_item->>'percentage','')::numeric,0) / 100;
      END IF;
    END LOOP;
  END IF;

  v_net := GREATEST(0, v_gross - v_general_tax - v_withholding - v_charges);
  IF v_rounding = 'nearest_shilling' THEN
    v_net := round(v_net,0);
  ELSIF v_rounding = 'nearest_cent' THEN
    v_net := round(v_net,2);
  END IF;

  RETURN jsonb_build_object(
    'gross_return', round(v_gross,4),
    'general_tax_amount', round(v_general_tax,4),
    'withholding_tax_amount', round(v_withholding,4),
    'other_charges_amount', round(v_charges,4),
    'total_deductions', round(v_general_tax + v_withholding + v_charges,4),
    'net_return', v_net,
    'maturity_payout', round(COALESCE(p_principal,0) + v_net,2),
    'accrual_days', v_days,
    'day_count_basis', v_basis,
    'rounding', v_rounding
  );
END;
$$;

REVOKE ALL ON FUNCTION public.funding_calculate_return(numeric,jsonb,numeric,integer,text,text,numeric,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.funding_calculate_return(numeric,jsonb,numeric,integer,text,text,numeric,jsonb) TO service_role, postgres;

CREATE OR REPLACE FUNCTION public.enqueue_funding_maturity_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  inserted_count integer := 0;
  cfg jsonb := '{}'::jsonb;
BEGIN
  SELECT configuration INTO cfg FROM public.funding_configuration WHERE id=1;
  cfg := COALESCE(cfg, '{}'::jsonb);

  WITH balances AS (
    SELECT c.id,c.funder_id,c.maturity_date,c.currency_code,c.principal_amount,c.status,
      COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='principal_received'),0)
        - COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='principal_repaid'),0) AS principal_due,
      COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='return_paid'),0) AS return_paid,
      c.terms_snapshot,c.agreed_return_rate,c.term_days,c.return_type,c.day_count_basis,c.tax_rate_snapshot,c.deductions_snapshot
    FROM public.funding_commitments c
    LEFT JOIN public.funding_liability_ledger l ON l.commitment_id=c.id
    WHERE c.status IN ('active_funding','funded','matured','partially_settled','overdue')
      AND c.maturity_date IS NOT NULL
    GROUP BY c.id
  ), calculated AS (
    SELECT b.*,
      public.funding_calculate_return(
        b.principal_amount,b.terms_snapshot,b.agreed_return_rate,b.term_days,
        b.return_type,b.day_count_basis,b.tax_rate_snapshot,b.deductions_snapshot
      ) AS return_calc
    FROM balances b
  ), due AS (
    SELECT c.*,
      GREATEST(0,COALESCE((c.return_calc->>'net_return')::numeric,0)-c.return_paid) AS return_due,
      (c.maturity_date-current_date) AS days_left
    FROM calculated c
  ), reminders AS (
    SELECT d.*,
      CASE WHEN d.days_left < 0 THEN d.days_left
           WHEN d.days_left = 0 THEN 0
           ELSE d.days_left END AS reminder_day
    FROM due d
    WHERE (
      d.days_left >= 0
      AND (
        (d.days_left=0 AND COALESCE((cfg->'notifications'->>'on_maturity')::boolean,true))
        OR (jsonb_typeof(cfg->'notifications'->'reminders_days_before')='array'
            AND EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(cfg->'notifications'->'reminders_days_before') x
              WHERE x.value ~ '^[0-9]+$' AND x.value::integer=d.days_left
            ))
      )
    ) OR (
      d.days_left < 0
      AND COALESCE((cfg->'notifications'->>'overdue_reminders')::boolean,true)
      AND (d.principal_due>0.01 OR d.return_due>0.01)
    )
  ), recipients AS (
    SELECT r.*,pa.user_id AS recipient_user_id,fp.legal_name,fp.email,fp.phone
    FROM reminders r
    JOIN public.funding_parties fp ON fp.id=r.funder_id
    JOIN public.personal_portal_accounts pa ON pa.account_status='active'
      AND (pa.funder_id=fp.id OR (fp.investor_id IS NOT NULL AND pa.investor_id=fp.investor_id))
  ), in_app AS (
    INSERT INTO public.notifications(kind,severity,title,body,link_view,link_ref,dedupe_key,created_by,metadata,recipient_user_id)
    SELECT 'funding_maturity',
      CASE WHEN days_left<=0 THEN 'warning' WHEN days_left<=7 THEN 'warning' ELSE 'info' END,
      CASE WHEN days_left<0 THEN 'Matured funding remains outstanding'
           WHEN days_left=0 THEN 'Funding reaches maturity today'
           ELSE 'Funding maturity in '||days_left||' days' END,
      'Contract #'||id||' for '||legal_name||' matures on '||maturity_date||
      '. Outstanding principal: '||round(GREATEST(0,principal_due),2)||' '||currency_code||
      '; estimated outstanding return: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.',
      'funding','commitment:'||id,
      CASE WHEN days_left<0 THEN 'funding-overdue:'||id||':'||current_date
           ELSE 'funding-maturity:'||id||':'||reminder_day END,
      'system:funding-maturity',
      jsonb_build_object('commitment_id',id,'maturity_date',maturity_date,'days_remaining',days_left,
        'principal_due',GREATEST(0,principal_due),'return_due',GREATEST(0,return_due),
        'return_calculation',return_calc,'configured_channels',COALESCE(cfg->'notifications'->'channels','["email"]'::jsonb)),
      recipient_user_id
    FROM recipients
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING 1
  ), channel_rows AS (
    SELECT r.*,
      ch.channel,
      CASE WHEN ch.channel='email' THEN r.email ELSE r.phone END AS contact
    FROM recipients r
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(cfg->'notifications'->'channels')='array'
           THEN cfg->'notifications'->'channels' ELSE '["email"]'::jsonb END
    ) AS ch(channel)
    WHERE ch.channel IN ('email','sms','whatsapp')
  ), queued AS (
    INSERT INTO public.notification_queue(event_type,channel,recipient_contact,payload,status,scheduled_for,dedupe_key)
    SELECT 'funding_maturity',channel,contact,
      jsonb_build_object(
        'name',legal_name,
        'subject',CASE WHEN days_left<0 THEN 'STARLINK funding maturity overdue'
                       WHEN days_left=0 THEN 'STARLINK funding matures today'
                       ELSE 'STARLINK funding maturity reminder' END,
        'message',
          CASE WHEN days_left<0 THEN 'Your STARLINK funding contract #'||id||' matured on '||maturity_date||'. Outstanding principal: '||round(GREATEST(0,principal_due),2)||' '||currency_code||'; estimated outstanding return: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.'
               WHEN days_left=0 THEN 'Your STARLINK funding contract #'||id||' reaches maturity today ('||maturity_date||'). Outstanding principal: '||round(GREATEST(0,principal_due),2)||' '||currency_code||'; estimated outstanding return: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.'
               ELSE 'Reminder: your STARLINK funding contract #'||id||' matures on '||maturity_date||' ('||days_left||' days remaining). Estimated return due: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.' END,
        'html','<p>'||replace(replace(replace(
          CASE WHEN days_left<0 THEN 'Your STARLINK funding contract #'||id||' matured on '||maturity_date||'. Outstanding principal: '||round(GREATEST(0,principal_due),2)||' '||currency_code||'; estimated outstanding return: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.'
               WHEN days_left=0 THEN 'Your STARLINK funding contract #'||id||' reaches maturity today ('||maturity_date||'). Outstanding principal: '||round(GREATEST(0,principal_due),2)||' '||currency_code||'; estimated outstanding return: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.'
               ELSE 'Reminder: your STARLINK funding contract #'||id||' matures on '||maturity_date||' ('||days_left||' days remaining). Estimated return due: '||round(GREATEST(0,return_due),2)||' '||currency_code||'.' END,
          '&','&amp;'),'<','&lt;'),'>','&gt;')||'</p>'
      ),
      'pending',now(),
      'funding-maturity:'||id||':'||COALESCE(reminder_day::text,'overdue')||':'||channel
    FROM channel_rows
    WHERE contact IS NOT NULL AND btrim(contact)<>''
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO inserted_count FROM in_app;

  RETURN inserted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_funding_maturity_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_funding_maturity_notifications() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.mark_overdue_funding_commitments()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  changed_count integer := 0;
BEGIN
  WITH totals AS (
    SELECT c.id,
      COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='principal_received'),0)
        - COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='principal_repaid'),0) AS principal_due,
      COALESCE(sum(l.amount) FILTER (WHERE l.entry_type='return_paid'),0) AS return_paid
    FROM public.funding_commitments c
    LEFT JOIN public.funding_liability_ledger l ON l.commitment_id=c.id
    GROUP BY c.id
  ), due AS (
    SELECT c.id,t.principal_due,t.return_paid,
      public.funding_calculate_return(
        c.principal_amount,c.terms_snapshot,c.agreed_return_rate,c.term_days,
        c.return_type,c.day_count_basis,c.tax_rate_snapshot,c.deductions_snapshot
      ) AS return_calc
    FROM public.funding_commitments c
    JOIN totals t ON t.id=c.id
    WHERE c.status IN ('matured','active_funding','funded','partially_settled')
      AND c.maturity_date<current_date
  )
  UPDATE public.funding_commitments c
  SET status='overdue',overdue_at=COALESCE(c.overdue_at,now()),updated_at=now()
  FROM due d
  WHERE d.id=c.id
    AND (d.principal_due>0.01 OR GREATEST(0,COALESCE((d.return_calc->>'net_return')::numeric,0)-d.return_paid)>0.01);

  GET DIAGNOSTICS changed_count = ROW_COUNT;
  RETURN changed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_overdue_funding_commitments() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_overdue_funding_commitments() TO postgres, service_role;
