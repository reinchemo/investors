create or replace function public.enqueue_task_deadline_reminders()
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  r record;
  v_contact text;
  v_message text;
  v_count integer := 0;
  v_queue_id uuid;
begin
  for r in
    select rem.id as reminder_id, rem.task_id, rem.staff_id, rem.channel,
           rem.reminder_days, t.title, t.deadline, t.status as task_status,
           s.full_name, s.phone, s.email, p.user_id
    from public.task_notification_reminders rem
    join public.tasks t on t.id = rem.task_id
    join public.staff s on s.id = rem.staff_id
    left join public.personal_portal_accounts p
      on p.staff_id = rem.staff_id and p.account_status = 'active'
    where rem.status = 'scheduled'
      and rem.scheduled_for <= now()
      and t.deleted_at is null
      and t.status not in ('approved','completed','cancelled','rejected')
      and s.status = 'active'
      and s.deleted_at is null
    order by rem.scheduled_for
    for update of rem skip locked
  loop
    v_contact := case when r.channel = 'email' then r.email else r.phone end;
    v_message := 'STARLINK task reminder: "' || r.title || '" is due in ' ||
      r.reminder_days || ' day(s) (' || r.deadline || '). Please review your task in the employee portal.';
    if v_contact is not null and length(trim(v_contact)) > 0 then
      insert into public.notification_queue(event_type, channel, recipient_contact, payload, status, scheduled_for)
      values (
        'task_deadline_reminder', r.channel, trim(v_contact),
        jsonb_build_object(
          'message', v_message,
          'subject', 'Task due in ' || r.reminder_days || ' day(s): ' || r.title,
          'html', '<p>Hello ' || coalesce(r.full_name,'there') || ',</p><p>' || v_message || '</p><p>Please sign in to your STARLINK employee portal.</p>',
          'task_id', r.task_id, 'staff_id', r.staff_id, 'reminder_days', r.reminder_days
        ),
        'pending', now()
      ) returning id into v_queue_id;
    else
      v_queue_id := null;
    end if;

    if r.user_id is not null then
      insert into public.notifications(
        recipient_user_id, kind, severity, title, body, link_view, link_ref,
        dedupe_key, metadata
      ) values (
        r.user_id, 'task_deadline_reminder',
        case when r.reminder_days = 1 then 'warning' else 'info' end,
        'Task deadline approaching',
        '"' || r.title || '" is due in ' || r.reminder_days || ' day(s).',
        'tasks', r.task_id,
        'task-reminder:' || r.task_id || ':' || r.staff_id || ':' || r.reminder_days,
        jsonb_build_object('task_id',r.task_id,'staff_id',r.staff_id,'reminder_days',r.reminder_days)
      ) on conflict do nothing;
    end if;

    update public.task_notification_reminders
      set status = case when v_queue_id is null then 'skipped' else 'queued' end,
          queue_id = v_queue_id
      where id = r.reminder_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.enqueue_task_deadline_reminders() from public, anon, authenticated;
grant execute on function public.enqueue_task_deadline_reminders() to service_role;

select cron.schedule(
  'task-deadline-reminders-every-15-minutes',
  '*/15 * * * *',
  'select public.enqueue_task_deadline_reminders();'
);
