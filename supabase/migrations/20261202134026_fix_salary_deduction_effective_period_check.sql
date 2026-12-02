do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.staff_salary_deductions'::regclass
      and conname = 'staff_salary_deductions_effective_period_check'
  ) then
    alter table public.staff_salary_deductions
      add constraint staff_salary_deductions_effective_period_check
      check (effective_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
  end if;
end $$;
