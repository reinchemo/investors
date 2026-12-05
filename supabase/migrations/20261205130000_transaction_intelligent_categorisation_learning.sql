create table if not exists public.transaction_learning_patterns (
  pattern_key text primary key,
  description_norm text not null default '',
  supplier_norm text not null default '',
  reference_norm text not null default '',
  transaction_type text not null,
  category text not null,
  location text,
  sample_count integer not null default 1 check (sample_count > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create index if not exists transaction_learning_patterns_supplier_idx on public.transaction_learning_patterns (supplier_norm);
create index if not exists transaction_learning_patterns_reference_idx on public.transaction_learning_patterns (reference_norm);
create table if not exists public.transaction_learning_settings (
  setting_key text primary key default 'default',
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint transaction_learning_settings_singleton check (setting_key = 'default')
);
insert into public.transaction_learning_settings (setting_key, enabled)
values ('default', true)
on conflict (setting_key) do nothing;
alter table public.transaction_learning_patterns enable row level security;
alter table public.transaction_learning_settings enable row level security;
drop policy if exists "Authenticated finance users manage transaction learning patterns" on public.transaction_learning_patterns;
create policy "Authenticated finance users manage transaction learning patterns"
on public.transaction_learning_patterns for all to authenticated
using (true) with check (true);
drop policy if exists "Authenticated finance users manage transaction learning settings" on public.transaction_learning_settings;
create policy "Authenticated finance users manage transaction learning settings"
on public.transaction_learning_settings for all to authenticated
using (true) with check (true);
grant select, insert, update, delete on public.transaction_learning_patterns to authenticated;
grant select, insert, update, delete on public.transaction_learning_settings to authenticated;
