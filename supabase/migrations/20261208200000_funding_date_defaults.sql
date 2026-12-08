-- Backfill newly added optional date and holiday fields only on untouched default configuration.
UPDATE public.funding_configuration
SET configuration = jsonb_set(
  jsonb_set(configuration, '{dates,fixed_maturity_date}', 'null'::jsonb, true),
  '{maturity,holidays}', '[]'::jsonb, true
), updated_at = now()
WHERE id = 1
  AND updated_by IS NULL
  AND NOT (configuration->'dates' ? 'fixed_maturity_date');
