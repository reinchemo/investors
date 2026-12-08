-- Use the conventional accrual interval: exclude the start date and include the maturity date.
-- Do not overwrite settings already saved by an administrator.
UPDATE public.funding_configuration
SET configuration = jsonb_set(configuration, '{maturity,start_date_inclusive}', 'false'::jsonb, true),
    updated_at = now()
WHERE id = 1
  AND updated_by IS NULL
  AND configuration->'maturity'->>'start_date_inclusive' = 'true';
