-- Reference copy of the migration applied to the watchlog Supabase project on 2026-12-20.
-- Nothing secret here: the organizer PIN is stored only as a bcrypt hash, set from the page.

-- Kashta Pro Max: RSVP and plan state for a no-sign-in invite page.
-- Sits beside watchlog and shares nothing with it.

create schema if not exists kashta_internal;
revoke all on schema kashta_internal from public, anon, authenticated;

-- One row per member: which slots they can make, and their food vote.
create table public.kashta_responses (
  member_id  text primary key check (member_id ~ '^[a-z][a-z0-9-]{1,30}$'),
  slots      text[] not null default '{}'
             check (slots <@ array[
               'w1-thu-eve','w1-thu-night','w1-fri-am','w1-fri-pm','w1-fri-eve','w1-fri-night','w1-sat-am','w1-sat-pm','w1-sat-eve',
               'w2-thu-eve','w2-thu-night','w2-fri-am','w2-fri-pm','w2-fri-eve','w2-fri-night','w2-sat-am','w2-sat-pm','w2-sat-eve'
             ]::text[] and cardinality(slots) <= 18),
  is_out     boolean not null default false,
  food       text check (food is null or food in ('burgers','mashawi','machboos','takeout')),
  updated_at timestamptz not null default now()
);

-- Single row: what the organizer has locked in.
create table public.kashta_state (
  id         int primary key default 1 check (id = 1),
  lock_start text,
  lock_end   text,
  food_lock  text check (food_lock is null or food_lock in ('burgers','mashawi','machboos','takeout')),
  costs      jsonb not null default '[]'::jsonb,
  note       text check (note is null or length(note) <= 280),
  updated_at timestamptz not null default now()
);
insert into public.kashta_state default values;

-- Organizer PIN (hashed) and failed-attempt log. Not reachable through the API.
create table kashta_internal.secrets (
  id         int primary key default 1 check (id = 1),
  pin_hash   text,
  setup_hash text
);
insert into kashta_internal.secrets default values;
create table kashta_internal.attempts (at timestamptz not null default now());
alter table kashta_internal.secrets  enable row level security;
alter table kashta_internal.attempts enable row level security;

alter table public.kashta_responses enable row level security;
alter table public.kashta_state     enable row level security;

revoke all on public.kashta_responses, public.kashta_state from anon, authenticated;
grant select, insert, update on public.kashta_responses to anon, authenticated;
grant select on public.kashta_state to anon, authenticated;

-- Honor system by design: anyone with the link can read and set answers. Nobody can delete.
create policy kashta_responses_read   on public.kashta_responses for select to anon, authenticated using (true);
create policy kashta_responses_insert on public.kashta_responses for insert to anon, authenticated with check (true);
create policy kashta_responses_update on public.kashta_responses for update to anon, authenticated using (true) with check (true);
create policy kashta_state_read       on public.kashta_state     for select to anon, authenticated using (true);

-- Keep the table small and stamp changes.
create function kashta_internal.responses_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and (select count(*) from public.kashta_responses) >= 40 then
    raise exception 'kashta is full';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger kashta_responses_guard before insert or update on public.kashta_responses
  for each row execute function kashta_internal.responses_guard();

-- PIN check with a simple lockout: 8 wrong tries in 10 minutes blocks everyone for the rest of the window.
create function kashta_internal.verify(p_pin text) returns text
language plpgsql security definer set search_path = '' as $$
declare h text; fails int;
begin
  select count(*) into fails from kashta_internal.attempts where at > now() - interval '10 minutes';
  if fails >= 8 then return 'locked'; end if;
  select pin_hash into h from kashta_internal.secrets where id = 1;
  if h is null then return 'unset'; end if;
  if p_pin is not null and length(p_pin) <= 64 and extensions.crypt(p_pin, h) = h then return 'ok'; end if;
  insert into kashta_internal.attempts default values;
  return 'no';
end $$;

create function public.kashta_admin_check(p_pin text) returns text
language sql security definer set search_path = '' as $$
  select kashta_internal.verify(p_pin);
$$;

-- First-time PIN setup with a one-time token.
create function public.kashta_admin_setup(p_token text, p_pin text) returns text
language plpgsql security definer set search_path = '' as $$
declare s text; fails int;
begin
  select count(*) into fails from kashta_internal.attempts where at > now() - interval '10 minutes';
  if fails >= 8 then return 'locked'; end if;
  if p_pin is null or p_pin !~ '^[0-9]{4,8}$' then return 'bad_pin'; end if;
  select setup_hash into s from kashta_internal.secrets where id = 1;
  if s is null or p_token is null or length(p_token) > 128 or extensions.crypt(p_token, s) <> s then
    insert into kashta_internal.attempts default values;
    return 'no';
  end if;
  update kashta_internal.secrets
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 10)), setup_hash = null
   where id = 1;
  return 'ok';
end $$;

create function public.kashta_admin_save(p_pin text, p_patch jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare v text; allowed text[] := array[
  'w1-thu-eve','w1-thu-night','w1-fri-am','w1-fri-pm','w1-fri-eve','w1-fri-night','w1-sat-am','w1-sat-pm','w1-sat-eve',
  'w2-thu-eve','w2-thu-night','w2-fri-am','w2-fri-pm','w2-fri-eve','w2-fri-night','w2-sat-am','w2-sat-pm','w2-sat-eve'];
begin
  v := kashta_internal.verify(p_pin);
  if v <> 'ok' then return v; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or octet_length(p_patch::text) > 6000 then return 'bad_input'; end if;
  if p_patch ? 'lock_start' and p_patch->>'lock_start' is not null and not (p_patch->>'lock_start' = any(allowed)) then return 'bad_input'; end if;
  if p_patch ? 'lock_end'   and p_patch->>'lock_end'   is not null and not (p_patch->>'lock_end'   = any(allowed)) then return 'bad_input'; end if;
  if p_patch ? 'costs' and (jsonb_typeof(p_patch->'costs') <> 'array' or jsonb_array_length(p_patch->'costs') > 20) then return 'bad_input'; end if;
  if p_patch ? 'food_lock' and p_patch->>'food_lock' is not null
     and p_patch->>'food_lock' not in ('burgers','mashawi','machboos','takeout') then return 'bad_input'; end if;
  if p_patch ? 'note' and length(coalesce(p_patch->>'note','')) > 280 then return 'bad_input'; end if;
  update public.kashta_state set
    lock_start = case when p_patch ? 'lock_start' then p_patch->>'lock_start' else lock_start end,
    lock_end   = case when p_patch ? 'lock_end'   then p_patch->>'lock_end'   else lock_end end,
    food_lock  = case when p_patch ? 'food_lock'  then p_patch->>'food_lock'  else food_lock end,
    costs      = case when p_patch ? 'costs'      then p_patch->'costs'       else costs end,
    note       = case when p_patch ? 'note'       then nullif(p_patch->>'note','') else note end,
    updated_at = now()
  where id = 1;
  return 'ok';
end $$;

create function public.kashta_admin_clear(p_pin text, p_member text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text;
begin
  v := kashta_internal.verify(p_pin);
  if v <> 'ok' then return v; end if;
  if p_member = '*' then
    delete from public.kashta_responses where true;
  else
    delete from public.kashta_responses where member_id = p_member;
  end if;
  return 'ok';
end $$;

revoke execute on function public.kashta_admin_check(text), public.kashta_admin_setup(text, text),
  public.kashta_admin_save(text, jsonb), public.kashta_admin_clear(text, text) from public;
grant execute on function public.kashta_admin_check(text), public.kashta_admin_setup(text, text),
  public.kashta_admin_save(text, jsonb), public.kashta_admin_clear(text, text) to anon, authenticated;
revoke execute on function kashta_internal.verify(text), kashta_internal.responses_guard() from public, anon, authenticated;

-- Live updates on the page.
alter publication supabase_realtime add table public.kashta_responses, public.kashta_state;


-- ===== Second migration, applied 2026-12-20 =====

-- Kashta Pro Max, build 2: ranked food vote, job votes, car seats, pledge, shared checklist.
-- Additive only, so phones still running the first build keep working.

alter table public.kashta_responses
  add column food_ranks  text[] not null default '{}'
    check (food_ranks <@ array['burgers','mashawi','machboos','takeout']::text[] and cardinality(food_ranks) <= 4),
  add column vote_cook   text check (vote_cook   is null or vote_cook   ~ '^[a-z][a-z0-9-]{1,30}$'),
  add column vote_runner text check (vote_runner is null or vote_runner ~ '^[a-z][a-z0-9-]{1,30}$'),
  add column car_seats   smallint check (car_seats is null or car_seats between 1 and 8),
  add column ride_with   text check (ride_with   is null or ride_with   ~ '^[a-z][a-z0-9-]{1,30}$'),
  add column pledged     boolean not null default false;

-- Carry the single food votes over as first choices.
update public.kashta_responses set food_ranks = array[food] where food is not null and food_ranks = '{}';

alter table public.kashta_state
  add column cook_lock   text check (cook_lock   is null or cook_lock   ~ '^[a-z][a-z0-9-]{1,30}$'),
  add column runner_lock text check (runner_lock is null or runner_lock ~ '^[a-z][a-z0-9-]{1,30}$');

-- Shared checklist ticks: one row per item.
create table public.kashta_checks (
  item       text primary key check (item ~ '^[a-z0-9-]{1,40}$'),
  done       boolean not null default true,
  by_member  text check (by_member is null or by_member ~ '^[a-z][a-z0-9-]{1,30}$'),
  updated_at timestamptz not null default now()
);
alter table public.kashta_checks enable row level security;
revoke all on public.kashta_checks from anon, authenticated;
grant select, insert, update on public.kashta_checks to anon, authenticated;
create policy kashta_checks_read   on public.kashta_checks for select to anon, authenticated using (true);
create policy kashta_checks_insert on public.kashta_checks for insert to anon, authenticated with check (true);
create policy kashta_checks_update on public.kashta_checks for update to anon, authenticated using (true) with check (true);

create function kashta_internal.checks_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and (select count(*) from public.kashta_checks) >= 300 then
    raise exception 'checklist is full';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger kashta_checks_guard before insert or update on public.kashta_checks
  for each row execute function kashta_internal.checks_guard();

-- Seats: a car can never be overbooked, even when two people tap at the same moment.
create or replace function kashta_internal.responses_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare seats int; taken int;
begin
  if tg_op = 'INSERT' and (select count(*) from public.kashta_responses) >= 40 then
    raise exception 'kashta is full';
  end if;
  if new.is_out then
    new.ride_with := null;
    new.car_seats := null;
  end if;
  if new.car_seats is not null then
    new.ride_with := null; -- a driver rides in his own car
    select count(*) into taken from public.kashta_responses where ride_with = new.member_id;
    if taken > new.car_seats then raise exception 'seats taken'; end if;
  end if;
  if new.ride_with is not null and (tg_op = 'INSERT' or new.ride_with is distinct from old.ride_with) then
    if new.ride_with = new.member_id then raise exception 'not driving'; end if;
    -- Lock the driver's row so concurrent passengers queue up behind each other.
    select car_seats into seats from public.kashta_responses where member_id = new.ride_with for update;
    if seats is null then raise exception 'not driving'; end if;
    select count(*) into taken from public.kashta_responses where ride_with = new.ride_with and member_id <> new.member_id;
    if taken >= seats then raise exception 'car full'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- When a driver stops driving (or his answer is cleared), his passengers are set free.
create function kashta_internal.responses_after() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.kashta_responses set ride_with = null where ride_with = old.member_id;
  elsif old.car_seats is not null and new.car_seats is null then
    update public.kashta_responses set ride_with = null where ride_with = new.member_id;
  end if;
  return null;
end $$;
create trigger kashta_responses_after after update or delete on public.kashta_responses
  for each row execute function kashta_internal.responses_after();

revoke execute on function kashta_internal.checks_guard(), kashta_internal.responses_after() from public, anon, authenticated;

-- Organizer can also assign the cook and the jam'iya run.
create or replace function public.kashta_admin_save(p_pin text, p_patch jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare v text; k text; allowed text[] := array[
  'w1-thu-eve','w1-thu-night','w1-fri-am','w1-fri-pm','w1-fri-eve','w1-fri-night','w1-sat-am','w1-sat-pm','w1-sat-eve',
  'w2-thu-eve','w2-thu-night','w2-fri-am','w2-fri-pm','w2-fri-eve','w2-fri-night','w2-sat-am','w2-sat-pm','w2-sat-eve'];
begin
  v := kashta_internal.verify(p_pin);
  if v <> 'ok' then return v; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or octet_length(p_patch::text) > 6000 then return 'bad_input'; end if;
  if p_patch ? 'lock_start' and p_patch->>'lock_start' is not null and not (p_patch->>'lock_start' = any(allowed)) then return 'bad_input'; end if;
  if p_patch ? 'lock_end'   and p_patch->>'lock_end'   is not null and not (p_patch->>'lock_end'   = any(allowed)) then return 'bad_input'; end if;
  if p_patch ? 'costs' and (jsonb_typeof(p_patch->'costs') <> 'array' or jsonb_array_length(p_patch->'costs') > 20) then return 'bad_input'; end if;
  if p_patch ? 'food_lock' and p_patch->>'food_lock' is not null
     and p_patch->>'food_lock' not in ('burgers','mashawi','machboos','takeout') then return 'bad_input'; end if;
  if p_patch ? 'note' and length(coalesce(p_patch->>'note','')) > 280 then return 'bad_input'; end if;
  foreach k in array array['cook_lock','runner_lock'] loop
    if p_patch ? k and p_patch->>k is not null and p_patch->>k !~ '^[a-z][a-z0-9-]{1,30}$' then return 'bad_input'; end if;
  end loop;
  update public.kashta_state set
    lock_start  = case when p_patch ? 'lock_start'  then p_patch->>'lock_start'  else lock_start end,
    lock_end    = case when p_patch ? 'lock_end'    then p_patch->>'lock_end'    else lock_end end,
    food_lock   = case when p_patch ? 'food_lock'   then p_patch->>'food_lock'   else food_lock end,
    cook_lock   = case when p_patch ? 'cook_lock'   then p_patch->>'cook_lock'   else cook_lock end,
    runner_lock = case when p_patch ? 'runner_lock' then p_patch->>'runner_lock' else runner_lock end,
    costs       = case when p_patch ? 'costs'       then p_patch->'costs'        else costs end,
    note        = case when p_patch ? 'note'        then nullif(p_patch->>'note','') else note end,
    updated_at  = now()
  where id = 1;
  return 'ok';
end $$;

alter publication supabase_realtime add table public.kashta_checks;

-- ---------------------------------------------------------------------------------------------
-- Camp layouts (the "setup" section): one row per person. Applied as migration kashta_layouts.
-- ---------------------------------------------------------------------------------------------
create table public.kashta_layouts (
  member_id  text primary key check (member_id ~ '^[a-z][a-z0-9-]{1,30}$'),
  items      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.kashta_layouts enable row level security;
revoke all on public.kashta_layouts from anon, authenticated;
grant select, insert, update on public.kashta_layouts to anon, authenticated;
create policy kashta_layouts_read   on public.kashta_layouts for select to anon, authenticated using (true);
create policy kashta_layouts_insert on public.kashta_layouts for insert to anon, authenticated with check (true);
create policy kashta_layouts_update on public.kashta_layouts for update to anon, authenticated using (true) with check (true);

-- A layout is a short list of {t, x, y, r, v}: a known shape, a sane size, nothing else.
create function kashta_internal.layouts_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare el jsonb;
begin
  if tg_op = 'INSERT' and (select count(*) from public.kashta_layouts) >= 60 then
    raise exception 'layout board is full';
  end if;
  if jsonb_typeof(new.items) is distinct from 'array'
     or jsonb_array_length(new.items) < 1 or jsonb_array_length(new.items) > 80
     or length(new.items::text) > 12000 then
    raise exception 'bad layout';
  end if;
  for el in select value from jsonb_array_elements(new.items) loop
    if jsonb_typeof(el) is distinct from 'object'
       or jsonb_typeof(el -> 't') is distinct from 'string' or length(el ->> 't') > 12
       or jsonb_typeof(el -> 'x') is distinct from 'number'
       or jsonb_typeof(el -> 'y') is distinct from 'number' then
      raise exception 'bad layout item';
    end if;
  end loop;
  new.updated_at := now();
  return new;
end $$;
create trigger kashta_layouts_guard before insert or update on public.kashta_layouts
  for each row execute function kashta_internal.layouts_guard();

alter publication supabase_realtime add table public.kashta_layouts;
