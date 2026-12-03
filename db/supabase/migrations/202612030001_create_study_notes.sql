begin;

create table if not exists public.study_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  bank_id text not null,
  title text not null default '',
  content text not null default '',
  updated_at timestamptz not null default now(),
  unique (user_id, bank_id)
);

alter table public.study_notes enable row level security;

revoke all on public.study_notes from public, anon, authenticated;
grant select, insert, update, delete on public.study_notes to authenticated;

drop policy if exists study_notes_select_own on public.study_notes;
create policy study_notes_select_own on public.study_notes for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists study_notes_insert_own on public.study_notes;
create policy study_notes_insert_own on public.study_notes for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists study_notes_update_own on public.study_notes;
create policy study_notes_update_own on public.study_notes for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists study_notes_delete_own on public.study_notes;
create policy study_notes_delete_own on public.study_notes for delete to authenticated
  using ((select auth.uid()) = user_id);

-- Keep the cloud copy on ties and return the actual winner to an upsert's RETURNING clause.
create or replace function public.keep_latest_study_note()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.updated_at <= old.updated_at then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.keep_latest_study_note() from public, anon, authenticated;

drop trigger if exists study_notes_keep_latest on public.study_notes;
create trigger study_notes_keep_latest before update on public.study_notes
  for each row execute function public.keep_latest_study_note();

commit;
