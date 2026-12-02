-- Salary deductions are managed by trusted payroll workflows only.
alter table public.staff_salary_deductions enable row level security;
revoke all on public.staff_salary_deductions from public, anon, authenticated;
grant all on public.staff_salary_deductions to service_role;
