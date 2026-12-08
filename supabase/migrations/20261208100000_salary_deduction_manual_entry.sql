-- Record whether a salary deduction was entered manually or backed by M-PESA.
-- Historical rows are classified from their existing M-PESA reference; no payroll data changes.
alter table public.staff_salary_deductions
  add column if not exists entry_method text not null default 'manual',
  add column if not exists mpesa_date date;

update public.staff_salary_deductions
set entry_method = case when nullif(trim(mpesa_reference), '') is not null then 'mpesa' else 'manual' end
where entry_method = 'manual';

alter table public.staff_salary_deductions
  drop constraint if exists staff_salary_deductions_entry_method_check;
alter table public.staff_salary_deductions
  add constraint staff_salary_deductions_entry_method_check
  check (entry_method in ('manual','mpesa'));

alter table public.staff_salary_deductions
  drop constraint if exists staff_salary_deductions_entry_method_reference_check;
alter table public.staff_salary_deductions
  add constraint staff_salary_deductions_entry_method_reference_check
  check (
    (entry_method = 'manual' and mpesa_reference is null)
    or
    (entry_method = 'mpesa' and mpesa_reference is not null and length(trim(mpesa_reference)) between 8 and 12)
  );
