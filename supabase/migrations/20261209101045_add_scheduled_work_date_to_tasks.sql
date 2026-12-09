-- Persist the administrator-confirmed installation / scheduled work date.
-- Idempotent because the production database already records this migration.
alter table public.tasks
  add column if not exists scheduled_work_date date;

create index if not exists tasks_scheduled_work_date_idx
  on public.tasks (scheduled_work_date)
  where scheduled_work_date is not null;
