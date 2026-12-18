-- Watchlog friends: run this once in Supabase > SQL Editor (after supabase.sql).

create table if not exists public.profiles (
  id uuid primary key default auth.uid() references auth.users on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null default '' check (char_length(display_name) <= 40),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select to authenticated using (true);
drop policy if exists "profiles insert own" on public.profiles;
create policy "profiles insert own" on public.profiles for insert to authenticated with check (id = auth.uid());
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
grant select, insert on public.profiles to authenticated;
grant update (username, display_name) on public.profiles to authenticated;

create table if not exists public.friendships (
  requester uuid not null default auth.uid() references auth.users on delete cascade,
  addressee uuid not null references auth.users on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
alter table public.friendships enable row level security;
drop policy if exists "friendships read own" on public.friendships;
create policy "friendships read own" on public.friendships for select to authenticated using (auth.uid() in (requester, addressee));
drop policy if exists "friendships request" on public.friendships;
create policy "friendships request" on public.friendships for insert to authenticated with check (requester = auth.uid() and status = 'pending');
drop policy if exists "friendships accept" on public.friendships;
create policy "friendships accept" on public.friendships for update to authenticated using (addressee = auth.uid()) with check (addressee = auth.uid());
drop policy if exists "friendships remove" on public.friendships;
create policy "friendships remove" on public.friendships for delete to authenticated using (auth.uid() in (requester, addressee));
grant select, insert, delete on public.friendships to authenticated;
grant update (status) on public.friendships to authenticated;

create or replace function public.is_friend(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester = auth.uid() and f.addressee = other) or (f.addressee = auth.uid() and f.requester = other))
  );
$$;
revoke all on function public.is_friend(uuid) from public;
grant execute on function public.is_friend(uuid) to authenticated;

drop policy if exists "friends read" on public.entries;
create policy "friends read" on public.entries for select to authenticated using (public.is_friend(user_id));

create table if not exists public.recs (
  id bigint generated always as identity primary key,
  from_user uuid not null default auth.uid() references auth.users on delete cascade,
  to_user uuid not null references auth.users on delete cascade,
  media text not null check (media in ('movie','tv')),
  tmdb_id integer not null,
  title text not null default '' check (char_length(title) <= 200),
  poster text not null default '' check (char_length(poster) <= 200),
  kind text not null default 'film' check (kind in ('film','show','anime')),
  note text not null default '' check (char_length(note) <= 280),
  created_at timestamptz not null default now(),
  unique (from_user, to_user, media, tmdb_id)
);
alter table public.recs enable row level security;
drop policy if exists "recs read own" on public.recs;
create policy "recs read own" on public.recs for select to authenticated using (auth.uid() in (from_user, to_user));
drop policy if exists "recs send to friends" on public.recs;
create policy "recs send to friends" on public.recs for insert to authenticated with check (from_user = auth.uid() and public.is_friend(to_user));
drop policy if exists "recs remove own" on public.recs;
create policy "recs remove own" on public.recs for delete to authenticated using (auth.uid() in (from_user, to_user));
grant select, insert, delete on public.recs to authenticated;

-- Replies: the person who received a recommendation can write a short reply, and change nothing else on the row.
alter table public.recs add column if not exists reply text not null default '' check (char_length(reply) <= 280);
alter table public.recs add column if not exists replied_at timestamptz;
revoke update on public.recs from anon, authenticated;
grant update (reply, replied_at) on public.recs to authenticated;
drop policy if exists "recs reply" on public.recs;
create policy "recs reply" on public.recs for update to authenticated using (to_user = auth.uid()) with check (to_user = auth.uid());

-- Keep-alive: a one-row table that a scheduled GitHub job reads every few days,
-- so the free Supabase project is not paused for inactivity. Read-only for everyone.
create table if not exists public.keepalive (
  id integer primary key default 1 check (id = 1),
  created_at timestamptz not null default now()
);
insert into public.keepalive (id) values (1) on conflict (id) do nothing;
alter table public.keepalive enable row level security;
drop policy if exists "keepalive read" on public.keepalive;
create policy "keepalive read" on public.keepalive for select to anon, authenticated using (true);
grant usage on schema public to anon;
grant select on public.keepalive to anon, authenticated;

-- Tightened edit rights (run after everything above). Supabase's "grant API access to new tables automatically"
-- gives signed-in and signed-out visitors every right on a new table, so the limits are set here explicitly.
-- Friendships: only the status can be edited (accepting a request); who a friendship is between cannot be rewritten.
revoke update on public.friendships from anon, authenticated;
grant update (status) on public.friendships to authenticated;
-- Profiles: only the username and display name can be edited.
revoke update on public.profiles from anon, authenticated;
grant update (username, display_name) on public.profiles to authenticated;
-- Signed-out visitors: no access to any table, except reading the keep-alive row.
revoke all on public.entries, public.friendships, public.profiles, public.recs, public.keepalive from anon;
grant select on public.keepalive to anon;
