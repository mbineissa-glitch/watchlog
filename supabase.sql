-- Watchlog: run this once in Supabase > SQL Editor.
create table if not exists public.entries (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  media text not null check (media in ('movie','tv')),
  tmdb_id integer not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, media, tmdb_id)
);
alter table public.entries enable row level security;
drop policy if exists "own rows" on public.entries;
create policy "own rows" on public.entries
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Let signed-in users reach the table through the API (row-level security above still limits each person to their own rows).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.entries to authenticated;
