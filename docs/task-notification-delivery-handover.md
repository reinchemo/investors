# STARLINK notification delivery and task operations handover

## What is deployed

- Task assignment workflow: Supabase Edge Function `task-assignment-workflows`.
- Queue delivery workers: `process-notification-queue` (SMS), `process-email-queue`, and `process-whatsapp-queue`.
- The task form stores one selected channel on `tasks.notification_channel` (WhatsApp by default).
- Direct assignments create employee portal notifications and enqueue one external message on the selected channel.
- Deadline reminders are scheduled for 5, 2, and 1 days before the task deadline.
- A 15-minute database cron job enqueues due reminders.
- Three one-minute cron jobs invoke the delivery workers.
- Worker authentication uses a secret stored in Supabase Vault. The secret is intentionally not committed to this repository.

## Verification performed

- The four Edge Function source files were retrieved from the active Supabase deployment and committed here.
- Queue worker endpoints were invoked with the private worker credential and returned HTTP 200 with empty queues.
- A request without the worker credential was rejected with HTTP 401.
- The SMS, email, and WhatsApp cron jobs have recent successful scheduler runs.
- The task reminder cron job is active.
- The notification queue contains historic completed and failed records. The failed records inspected were older dividend/manual-dispatch items from November 2026, not task-assignment test deliveries.
- No task reminder rows are currently scheduled because no qualifying newly assigned task/deadline was present during this check.

## Safety and remaining acceptance test

No real employee contact was used as a test recipient. Therefore successful delivery to a real handset/inbox has not been asserted. The final live acceptance test should assign a real task to a consenting test employee, verify the in-portal alert, verify exactly one selected external channel, and verify the 5/2/1-day reminder records. Do not test by sending messages to an employee without their agreement.

## Migration source provenance

The four notification migrations and five December 2 salary/task migration files are committed under `supabase/migrations`. The files for salary deductions, salary advances, and task operations marked as reconstructed are recovery copies rebuilt from the applied database catalog after their original SQL source was not found in the repository. They are intended as idempotent schema/source backups, not a claim that their text is byte-for-byte identical to the historical SQL originally applied.

The Supabase migration ledger also contains older November 17–23 security, payroll, and funding migrations whose source files are not present at their ledger-version paths in this repository. Those historical migrations were already applied before this notification task and were not recreated here because their exact SQL and intended ordering were not available. Preserve the live database state; do not replay reconstructed files against production without reviewing their dependencies first.

## Operational configuration

Required provider credentials remain server-side in Supabase Edge Function secrets (Kreative WhatsApp, BlessedTexts SMS, and Resend email). Never place provider credentials, the Vault worker secret, or the Supabase service-role key in browser code or Git.
