alter table public.transaction_learning_settings
  add column if not exists history_after timestamptz not null default '1970-01-01T00:00:00Z'::timestamptz;
