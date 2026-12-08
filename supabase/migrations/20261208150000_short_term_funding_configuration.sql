create table if not exists public.funding_configuration (
  id smallint primary key check (id = 1),
  configuration jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.funding_configuration enable row level security;
revoke all on public.funding_configuration from anon, authenticated;
grant all on public.funding_configuration to service_role;
insert into public.funding_configuration (id, configuration)
values (1, '{"funding":{"currency":"KES","target_amount":0,"minimum_contribution":1,"maximum_contribution":null,"duration_value":120,"duration_unit":"days"},"interest":{"rate":0,"rate_period":"entire_period","calculation_method":"fixed_period_return","compounding":false},"dates":{"start_date":null,"closing_date":null,"maturity_date_rule":"start_plus_duration","fixed_maturity_date":null},"maturity":{"day_count_method":"actual_365","start_date_inclusive":false,"end_date_inclusive":true,"weekend_treatment":"calendar_days","public_holiday_treatment":"calendar_days","holiday_calendar":"Kenya","holidays":[]},"taxes":{"tax_rate":0,"withholding_tax_rate":0,"other_charges":[]},"terms":{"eligibility":{},"conditions":[],"agreement_template":"","renewal":{"allowed":false,"automatic":false,"notice_days":30}},"earnings_display":{"show_accrued":true,"show_projected":true,"show_maturity_payout":true,"rounding":"nearest_shilling","currency":"KES"},"notifications":{"channels":["email"],"reminders_days_before":[7,3,1],"on_maturity":true,"overdue_reminders":true}}'::jsonb)
on conflict (id) do nothing;
comment on table public.funding_configuration is 'Single source of default short-term funding configuration. Accessed only through the authenticated funding-management Edge Function.';

alter table public.funding_opportunities add column if not exists configuration_snapshot jsonb not null default '{}'::jsonb;
comment on column public.funding_opportunities.configuration_snapshot is 'Frozen configuration defaults used when this opportunity draft was created; signed commitment snapshots remain authoritative.';
