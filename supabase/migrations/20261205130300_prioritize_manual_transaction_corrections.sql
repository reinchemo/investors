alter table public.transaction_learning_patterns
  add column if not exists manual_correction boolean not null default false;