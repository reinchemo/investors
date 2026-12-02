alter table public.tasks
  add column if not exists notification_channels text[] not null default array['whatsapp']::text[];
update public.tasks set notification_channels = array[notification_channel]
where notification_channels is null or cardinality(notification_channels) = 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.tasks'::regclass and conname = 'tasks_notification_channels_valid_check') then
    alter table public.tasks add constraint tasks_notification_channels_valid_check
    check (cardinality(notification_channels) between 1 and 3 and notification_channels <@ array['whatsapp','sms','email']::text[]);
  end if;
end $$;