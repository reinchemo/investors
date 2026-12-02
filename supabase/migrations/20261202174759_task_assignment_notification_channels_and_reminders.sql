-- Persist the administrator's chosen delivery channel for each task.
alter table public.tasks
  add column if not exists notification_channel text not null default 'whatsapp';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.tasks'::regclass
      and conname = 'tasks_notification_channel_check'
  ) then
    alter table public.tasks
      add constraint tasks_notification_channel_check
      check (notification_channel in ('whatsapp','sms','email'));
  end if;
end $$;

create table if not exists public.task_notification_reminders (
  id uuid primary key default gen_random_uuid(),
  task_id text not null references public.tasks(id) on delete cascade,
  staff_id bigint not null references public.staff(id),
  channel text not null check (channel in ('whatsapp','sms','email')),
  reminder_days integer not null check (reminder_days in (5,2,1)),
  scheduled_for timestamptz not null,
  status text not null default 'scheduled'
    check (status in ('scheduled','queued','sent','skipped','failed')),
  queue_id uuid references public.notification_queue(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint task_notification_reminders_task_id_staff_id_channel_remind_key
    unique (task_id,staff_id,channel,reminder_days)
);

create index if not exists idx_task_notification_reminders_due
  on public.task_notification_reminders(scheduled_for)
  where status = 'scheduled';

alter table public.task_notification_reminders enable row level security;
