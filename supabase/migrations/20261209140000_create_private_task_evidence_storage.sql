insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('task-evidence', 'task-evidence', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "Technicians upload own task evidence" on storage.objects;
create policy "Technicians upload own task evidence"
on storage.objects for insert to authenticated
with check (bucket_id = 'task-evidence' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Technicians read own task evidence" on storage.objects;
create policy "Technicians read own task evidence"
on storage.objects for select to authenticated
using (bucket_id = 'task-evidence' and (storage.foldername(name))[1] = auth.uid()::text);
