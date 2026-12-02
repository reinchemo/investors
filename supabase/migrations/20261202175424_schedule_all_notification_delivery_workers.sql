-- Queue workers validate this private Vault secret in their Edge Function handlers.
-- Keep the secret in Vault; do not add it to GitHub, browser code, or SQL literals.
select cron.schedule(
  'starlink-send-sms-queue-every-minute',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://ujhasodlnduoozlmxdbv.supabase.co/functions/v1/process-notification-queue',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-starlink-worker-secret',
        (select decrypted_secret from vault.decrypted_secrets where name='starlink_queue_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 15000
    );
  $job$
);

select cron.schedule(
  'starlink-send-email-queue-every-minute',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://ujhasodlnduoozlmxdbv.supabase.co/functions/v1/process-email-queue',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-starlink-worker-secret',
        (select decrypted_secret from vault.decrypted_secrets where name='starlink_queue_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 15000
    );
  $job$
);

select cron.schedule(
  'starlink-send-whatsapp-queue-every-minute',
  '* * * * *',
  $job$
    select net.http_post(
      url := 'https://ujhasodlnduoozlmxdbv.supabase.co/functions/v1/process-whatsapp-queue',
      headers := jsonb_build_object(
        'Content-Type','application/json',
        'x-starlink-worker-secret',
        (select decrypted_secret from vault.decrypted_secrets where name='starlink_queue_worker_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 15000
    );
  $job$
);
