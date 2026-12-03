-- Full Administrators may approve and post payroll runs they personally created.
-- Other roles retain the existing maker-checker separation.
CREATE OR REPLACE FUNCTION public.approve_payroll_run(p_run_id bigint)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_run public.payroll_runs%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.portal_management_can_edit('Payroll') then
    raise exception 'You do not have permission to approve payroll';
  end if;

  select * into v_run
  from public.payroll_runs
  where id = p_run_id
  for update;

  if not found then raise exception 'Payroll run not found'; end if;
  if v_run.status <> 'draft' then raise exception 'Only draft payroll runs can be approved'; end if;
  if v_run.created_by = auth.uid()::text and not public.is_full_admin() then
    raise exception 'Maker-checker rule: only a Full Administrator may approve their own payroll run';
  end if;
  if not exists (select 1 from public.payroll_items where run_id = p_run_id) then
    raise exception 'Payroll run has no payroll items';
  end if;
  if exists (
    select 1 from public.payroll_items
    where run_id = p_run_id and (salary_snapshot is null or salary_snapshot <= 0)
  ) then
    raise exception 'Payroll contains missing salary snapshots';
  end if;

  update public.payroll_runs
  set status = 'approved',
      approved_at = now(),
      approved_by = auth.uid()::text,
      locked_at = now(),
      locked_by = auth.uid()::text
  where id = p_run_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.post_payroll_run(p_run_id bigint, p_user text)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_run public.payroll_runs%rowtype;
  v_item record;
  v_txn_id text;
  v_location_id bigint;
  v_location_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.portal_management_can_edit('Payroll') then
    raise exception 'You do not have permission to post payroll';
  end if;

  select * into v_run
  from public.payroll_runs
  where id = p_run_id
  for update;

  if not found then raise exception 'Payroll run not found'; end if;
  if v_run.status <> 'approved' then
    raise exception 'Only approved payroll runs can be posted';
  end if;
  if v_run.approved_by = auth.uid()::text
     and not (public.is_full_admin() and v_run.created_by = auth.uid()::text) then
    raise exception 'Maker-checker rule: only the Full Administrator who created and approved this run may post their own payroll';
  end if;
  if exists (select 1 from public.payroll_items where run_id=p_run_id and transaction_id is not null) then
    raise exception 'Payroll run contains existing ledger links; refusing duplicate posting';
  end if;

  for v_item in
    select * from public.payroll_items where run_id = p_run_id order by staff_id
  loop
    select s.location_id, l.name
    into v_location_id, v_location_name
    from public.staff s
    left join public.locations l on l.id=s.location_id
    where s.id=v_item.staff_id;

    v_txn_id := 'TXN-PAY-' || v_run.period || '-' || v_item.staff_id || '-' || replace(gen_random_uuid()::text,'-','');

    insert into public.transactions (
      id, date, type, category, description, amount, fee, method,
      reference, location, location_id, staff_id, payroll_run_id,
      status, recon_status, created_by
    ) values (
      v_txn_id, v_run.run_date, 'expense', 'Salaries',
      'Net payroll payment for ' || v_run.period,
      v_item.net, 0, 'bank',
      'PR-' || v_run.period || '-' || v_item.staff_id || '-' || replace(gen_random_uuid()::text,'-',''),
      v_location_name, v_location_id, v_item.staff_id, p_run_id,
      'posted', 'na', auth.uid()::text
    );

    update public.payroll_items
    set transaction_id = v_txn_id
    where id = v_item.id;
  end loop;

  update public.payroll_runs
  set status='posted', posted_at=now(), posted_by=auth.uid()::text
  where id=p_run_id;
end;
$function$;
