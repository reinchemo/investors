alter table public.tasks
  add column if not exists customer_email text,
  add column if not exists customer_package text;