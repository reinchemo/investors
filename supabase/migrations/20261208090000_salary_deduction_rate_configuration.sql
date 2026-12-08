-- Extend salary deductions with admin-managed rate configuration.
-- Existing rows remain fixed-amount records and are not rewritten.
alter table public.staff_salary_deductions
  add column if not exists amount_basis text not null default 'fixed',
  add column if not exists is_admin_configured boolean not null default false,
  add column if not exists ends_period text;

alter table public.staff_salary_deductions
  drop constraint if exists staff_salary_deductions_amount_basis_check;
alter table public.staff_salary_deductions
  add constraint staff_salary_deductions_amount_basis_check
  check (amount_basis in ('fixed','percentage'));

alter table public.staff_salary_deductions
  drop constraint if exists staff_salary_deductions_ends_period_check;
alter table public.staff_salary_deductions
  add constraint staff_salary_deductions_ends_period_check
  check (ends_period is null or ends_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

alter table public.staff_salary_deductions
  drop constraint if exists staff_salary_deductions_percentage_limit_check;
alter table public.staff_salary_deductions
  add constraint staff_salary_deductions_percentage_limit_check
  check (amount_basis <> 'percentage' or amount <= 100);

create index if not exists staff_salary_deductions_admin_rules_idx
  on public.staff_salary_deductions(staff_id, effective_period, ends_period, status)
  where is_admin_configured = true;
