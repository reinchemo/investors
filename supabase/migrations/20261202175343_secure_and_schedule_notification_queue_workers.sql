create extension if not exists pg_net with schema extensions;

-- Create a per-project worker secret inside Vault; never store the value in source control.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'starlink_queue_worker_secret') then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'starlink_queue_worker_secret',
      'Private authentication secret for STARLINK notification queue workers'
    );
  end if;
end $$;

create or replace function public.verify_queue_worker_secret(p_secret text)
returns boolean
language sql
security definer
set search_path = public, vault
as $function$
  select exists(
    select 1 from vault.decrypted_secrets
    where name = 'starlink_queue_worker_secret'
      and decrypted_secret = p_secret
  );
$function$;

revoke all on function public.verify_queue_worker_secret(text) from public, anon, authenticated;
grant execute on function public.verify_queue_worker_secret(text) to service_role;
