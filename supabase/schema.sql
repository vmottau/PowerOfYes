-- Church volunteer app: database schema and access rules (many churches, one database).
-- Run this in the Supabase dashboard: SQL Editor -> New query -> paste -> Run.
-- It is safe to re-run: objects are created only if missing, and functions and policies are replaced.
--
-- Who can do what
--   Platform owner : the first account ever created. Adds churches and can help in any church.
--   Church admin   : runs one church: its look, its people and roles, plus everything a coordinator does.
--   Coordinator    : sees that church's volunteers, events, follow-ups and lists; records attendance.
--   Volunteer      : their own card at that church and the events they're assigned to, and can say
--                    "I can't make it" to an upcoming one (see cant_make_it below). They can also sign
--                    themselves up for events a coordinator opened for sign-up (see sign_up_for_event),
--                    and join the waitlist of one that's full (see join_waitlist).
-- Every row of church data carries church_id, and every rule below checks the person's role in that church.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now()
);

-- One row per church, including its "skin".
create table if not exists public.churches (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  org_name text not null check (length(trim(org_name)) > 0),
  app_title text not null default 'The Power of Yes',
  tagline text not null default 'No amount of effort is too big or too small.',
  primary_color text not null default '#5b2a86' check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  accent_color text not null default '#a259c6' check (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  logo text not null default '' check (length(logo) < 400000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A person's role at a church. Someone can belong to several churches.
create table if not exists public.memberships (
  church_id uuid not null references public.churches (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'volunteer' check (role in ('volunteer', 'coordinator', 'admin')),
  created_at timestamptz not null default now(),
  primary key (church_id, user_id)
);
create index if not exists memberships_user_idx on public.memberships (user_id);

-- Email invitations to a church with a role. Used when that person next signs in.
create table if not exists public.invites (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  email text not null check (email = lower(trim(email)) and email like '%@%'),
  role text not null check (role in ('volunteer', 'coordinator', 'admin')),
  invited_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (church_id, email)
);

-- Areas of interest (the checkboxes on the card), per church.
create table if not exists public.ministries (
  church_id uuid not null references public.churches (id) on delete cascade,
  id text not null check (id ~ '^[a-z0-9-]{1,60}$'),
  label text not null check (length(trim(label)) > 0),
  kind text not null default 'ministry' check (kind in ('ministry', 'event')),
  hint text not null default '',
  sort int not null default 100,
  active boolean not null default true,
  primary key (church_id, id)
);

create table if not exists public.volunteers (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  phone text not null default '',
  email text not null default '',
  ministries text[] not null default '{}',
  contacted boolean not null default false,
  source text not null default 'online' check (source in ('online', 'card')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (church_id, user_id),
  unique (id, church_id)
);
create index if not exists volunteers_church_email_idx on public.volunteers (church_id, lower(email));

-- Staff-only notes, kept apart so volunteers can never read them.
create table if not exists public.volunteer_notes (
  volunteer_id uuid primary key,
  church_id uuid not null,
  notes text not null default '',
  updated_at timestamptz not null default now(),
  foreign key (volunteer_id, church_id) references public.volunteers (id, church_id) on delete cascade
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  date date,
  time text not null default '',
  place text not null default '',
  area text,
  needed int check (needed is null or needed >= 0),
  notes text not null default '',
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, church_id),
  foreign key (church_id, area) references public.ministries (church_id, id) on delete set null (area)
);
create index if not exists events_church_date_idx on public.events (church_id, date);

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null,
  event_id uuid not null,
  volunteer_id uuid not null,
  status text not null default 'assigned' check (status in ('assigned', 'attended', 'missed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, volunteer_id),
  foreign key (event_id, church_id) references public.events (id, church_id) on delete cascade,
  foreign key (volunteer_id, church_id) references public.volunteers (id, church_id) on delete cascade
);
create index if not exists assignments_volunteer_idx on public.assignments (volunteer_id);
create index if not exists assignments_church_idx on public.assignments (church_id);

create table if not exists public.followups (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null,
  volunteer_id uuid not null,
  note text not null check (length(trim(note)) > 0),
  due date,
  assigned_to uuid references auth.users (id) on delete set null,
  done boolean not null default false,
  done_at timestamptz,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (volunteer_id, church_id) references public.volunteers (id, church_id) on delete cascade
);
create index if not exists followups_church_idx on public.followups (church_id, done, due);

-- Added for the "Can't make it" button. These lines bring an older database up to date when re-run.
alter table public.assignments add column if not exists cant_reason text not null default '' check (length(cant_reason) <= 500);
alter table public.assignments add column if not exists cant_at timestamptz;
alter table public.assignments drop constraint if exists assignments_status_check;
alter table public.assignments add constraint assignments_status_check
  check (status in ('assigned', 'attended', 'missed', 'cant_make_it'));
-- The follow-up made when a volunteer says they can't make it points at that assignment.
alter table public.followups add column if not exists assignment_id uuid references public.assignments (id) on delete set null;

-- Added for open sign-up. A coordinator ticks "Open for sign-up" on an event, and volunteers who checked
-- its area (or anyone, for a general event) can claim a spot on their own page until it's full.
alter table public.events add column if not exists open_signup boolean not null default false;
-- True when the volunteer signed themselves up, so coordinators can tell on the roster.
alter table public.assignments add column if not exists self_signup boolean not null default false;

-- Added for the waitlist. When an event open for sign-up is full, volunteers can join its waitlist.
-- When a spot opens (someone can't make it, is taken off the roster, or more people are needed),
-- the next person in line is put on the roster and emailed (see fill_from_waitlist).
create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null,
  event_id uuid not null,
  volunteer_id uuid not null,
  created_at timestamptz not null default now(),
  unique (event_id, volunteer_id),
  foreign key (event_id, church_id) references public.events (id, church_id) on delete cascade,
  foreign key (volunteer_id, church_id) references public.volunteers (id, church_id) on delete cascade
);
create index if not exists waitlist_church_idx on public.waitlist (church_id);
create index if not exists waitlist_volunteer_idx on public.waitlist (volunteer_id);
-- When the volunteer was moved up from the waitlist onto the roster (null if they weren't).
alter table public.assignments add column if not exists from_waitlist_at timestamptz;

-- Added for service hours (students who need volunteer hours for Confirmation, NHS or school).
-- The hours each person marked "Attended" earns at this event, or at this shift of a big event.
-- Left empty, the app works it out from the time ("9:00 am - noon" is 3 hours).
alter table public.events add column if not exists hours numeric(4,2);
alter table public.events drop constraint if exists events_hours_check;
alter table public.events add constraint events_hours_check check (hours is null or (hours > 0 and hours <= 24));
-- Added for jobs and shifts. A big event (say the church picnic) can hold jobs (Raffle tickets, BBQ booth,
-- Cleanup), and each job one or more time shifts (12-3, 3-6, 6-9). Each shift is stored as an event of
-- its own whose parent_id is the big event: name is the job, time is the shift's hours, needed is its
-- number of spots. So every shift has its own roster, sign-up, waitlist, "can't make it" and reminders.
-- A shift always has its big event's date, place, area and "open for sign-up" (see inherit_from_parent).
-- Events without shifts work as before, with one list of volunteers.
alter table public.events add column if not exists parent_id uuid;
-- the order shifts are listed in on the big event's page
alter table public.events add column if not exists sort int not null default 0;
alter table public.events drop constraint if exists events_parent_fk;
alter table public.events add constraint events_parent_fk
  foreign key (parent_id, church_id) references public.events (id, church_id) on delete cascade;
create index if not exists events_parent_idx on public.events (parent_id);

-- Added for weekly repeating events (like the Sunday lector schedule). Events with the same series_id are
-- one weekly series: each week is its own event with its own roster. See repeat_weekly below.
alter table public.events add column if not exists series_id uuid;
create index if not exists events_series_idx on public.events (series_id, date) where series_id is not null;

-- ---------------------------------------------------------------------------
-- Role helpers (security definer so the rules can read memberships without recursion)
-- ---------------------------------------------------------------------------

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_platform_admin from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.church_role(c uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.memberships where church_id = c and user_id = auth.uid()
$$;

create or replace function public.is_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.church_role(c) is not null or public.is_platform_admin()
$$;

create or replace function public.is_staff(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.church_role(c) in ('coordinator', 'admin'), false) or public.is_platform_admin()
$$;

create or replace function public.is_church_admin(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.church_role(c) = 'admin', false) or public.is_platform_admin()
$$;

create or replace function public.my_volunteer_id(c uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.volunteers where church_id = c and user_id = auth.uid()
$$;

-- True when the current user is staff at a church the other user belongs to (for the People list).
create or replace function public.can_see_profile(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select other = auth.uid() or public.is_platform_admin() or exists (
    select 1 from public.memberships mine
      join public.memberships theirs on theirs.church_id = mine.church_id
     where mine.user_id = auth.uid() and mine.role in ('coordinator', 'admin') and theirs.user_id = other)
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['churches', 'volunteers', 'volunteer_notes', 'events', 'assignments', 'followups'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- Every new login gets a profile. The very first account becomes the platform owner.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, is_platform_admin)
  values (new.id, lower(coalesce(new.email, '')), not exists (select 1 from public.profiles))
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only the platform owner can grant or remove platform-owner status, and one must always remain.
create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_platform_admin is distinct from old.is_platform_admin then
    if not public.is_platform_admin() then
      raise exception 'Only the platform owner can change this';
    end if;
    if old.is_platform_admin and (select count(*) from public.profiles where is_platform_admin) <= 1 then
      raise exception 'There must always be at least one platform owner';
    end if;
  end if;
  new.id := old.id;
  new.email := old.email;
  return new;
end;
$$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile();

-- A church always keeps at least one admin.
create or replace function public.guard_membership() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin')
     and (select count(*) from public.memberships where church_id = old.church_id and role = 'admin') <= 1
     and exists (select 1 from public.churches where id = old.church_id)
     -- the platform owner may hand a church to a new admin who hasn't signed in yet
     and not (public.is_platform_admin()
              and exists (select 1 from public.invites where church_id = old.church_id and role = 'admin')) then
    raise exception 'A church must always have at least one admin';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists memberships_guard on public.memberships;
create trigger memberships_guard before update or delete on public.memberships
  for each row execute function public.guard_membership();

-- An admin invitation can't be cancelled or downgraded while it's the church's only way to have an admin
-- (after the platform owner handed the church to someone who hasn't signed in yet).
create or replace function public.guard_admin_invite() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin')
     and exists (select 1 from public.churches where id = old.church_id)
     and not exists (select 1 from public.memberships where church_id = old.church_id and role = 'admin')
     and not exists (select 1 from public.invites where church_id = old.church_id and role = 'admin' and id <> old.id) then
    raise exception 'A church must always have at least one admin';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists invites_guard on public.invites;
create trigger invites_guard before update or delete on public.invites
  for each row execute function public.guard_admin_invite();

-- Only the platform owner changes a church's link name or pauses it (church admins edit its look).
create or replace function public.guard_church() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.slug is distinct from old.slug or new.active is distinct from old.active)
     and auth.uid() is not null and not public.is_platform_admin() then
    raise exception 'Only the platform owner can change a church''s link name or pause it';
  end if;
  return new;
end;
$$;
drop trigger if exists churches_guard on public.churches;
create trigger churches_guard before update on public.churches
  for each row execute function public.guard_church();

-- New churches start with the areas of interest from the Power of Yes card.
create or replace function public.seed_church_ministries() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.ministries (church_id, id, label, kind, hint, sort) values
    (new.id, 'childrens-liturgy', 'Children''s Liturgy', 'ministry', 'Once a month', 10),
    (new.id, 'hallow-helper', 'Hallow Helper', 'ministry', '5–10 min after Mass', 20),
    (new.id, 'parish-leadership', 'Parish Leadership', 'ministry', '', 30),
    (new.id, 'greeter-usher', 'Mass Greeter / Usher', 'ministry', '', 40),
    (new.id, 'parish-security', 'Parish Security', 'ministry', '', 50),
    (new.id, 'lawn-games', 'Outdoor Lawn Game Organizer', 'event', '', 60),
    (new.id, 'craft-flea', 'Craft Shows & Flea Market', 'event', '', 70),
    (new.id, 'pierogies', 'Pierogies', 'event', '', 80),
    (new.id, 'movie-night', 'Movie Night', 'event', '', 90),
    (new.id, 'potluck', 'International Pot Luck', 'event', '', 100),
    (new.id, 'pancake', 'All-You-Can-Eat Pancake Breakfast', 'event', '', 110)
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists churches_seed on public.churches;
create trigger churches_seed after insert on public.churches
  for each row execute function public.seed_church_ministries();

-- Volunteers editing their own card cannot change staff-only fields or move it to another church.
create or replace function public.guard_volunteer_fields() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.church_id := old.church_id;
  end if;
  if public.is_staff(new.church_id) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.contacted := false;
    new.source := 'online';
  else
    -- Linking an unclaimed paper card to the login with the same email is allowed (see sync_me).
    if not (old.user_id is null and new.user_id = auth.uid()
            and lower(old.email) = (select lower(email) from auth.users where id = auth.uid())) then
      new.user_id := old.user_id;
    end if;
    new.contacted := old.contacted;
    new.source := old.source;
  end if;
  return new;
end;
$$;
drop trigger if exists volunteers_guard on public.volunteers;
create trigger volunteers_guard before insert or update on public.volunteers
  for each row execute function public.guard_volunteer_fields();

-- Child rows can never point at another church's data (also enforced by the composite foreign keys).
create or replace function public.lock_church_id() returns trigger
language plpgsql as $$
begin
  new.church_id := old.church_id;
  return new;
end;
$$;
do $$
declare t text;
begin
  foreach t in array array['events', 'assignments', 'followups', 'volunteer_notes', 'invites', 'waitlist'] loop
    execute format('drop trigger if exists %I_lock_church on public.%I', t, t);
    execute format('create trigger %I_lock_church before update on public.%I for each row execute function public.lock_church_id()', t, t);
  end loop;
end $$;

-- Jobs and shifts: a shift always has its big event's date, place, area and "open for sign-up",
-- and never moves to another big event. Shifts can't have shifts of their own.
create or replace function public.inherit_from_parent() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.events;
begin
  if tg_op = 'UPDATE' then new.parent_id := old.parent_id; end if;
  if new.parent_id is null then return new; end if;
  if tg_op = 'INSERT' then
    -- a new shift locks its event, so a change to the event made at the same moment can't miss it
    -- (updates come from events_sync_shifts, which already holds the event's lock)
    select * into p from public.events where id = new.parent_id and church_id = new.church_id for share;
  else
    select * into p from public.events where id = new.parent_id and church_id = new.church_id;
  end if;
  if p.id is null then raise exception 'That event could not be found'; end if;
  if p.parent_id is not null then raise exception 'A shift can''t have shifts of its own'; end if;
  new.date := p.date;
  new.place := p.place;
  new.area := p.area;
  new.open_signup := p.open_signup;
  return new;
end;
$$;
drop trigger if exists events_inherit on public.events;
create trigger events_inherit before insert or update on public.events
  for each row execute function public.inherit_from_parent();

-- When the big event's date, place, area or sign-up changes, its shifts change with it
-- (the events_inherit trigger copies the new values onto each shift, and events_backfill then fills
-- any shift that just opened for sign-up from its waitlist).
create or replace function public.events_sync_shifts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.parent_id is null
     and (new.date, new.place, new.area, new.open_signup) is distinct from (old.date, old.place, old.area, old.open_signup) then
    update public.events set updated_at = now() where parent_id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists events_sync_shifts on public.events;
create trigger events_sync_shifts after update on public.events
  for each row execute function public.events_sync_shifts();

-- An event's name as volunteers and emails see it: "Church picnic: Raffle tickets" for a shift.
create or replace function public.event_title(ev public.events) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select p.name || ': ' from public.events p where p.id = ev.parent_id and p.church_id = ev.church_id), '') || ev.name
$$;
revoke execute on function public.event_title(public.events) from public, anon, authenticated;

-- An event's notes for volunteers, with the big event's notes first for a shift (null if there are none).
create or replace function public.event_notes(ev public.events) returns text
language sql stable security definer set search_path = public as $$
  select nullif(concat_ws(E'\n',
           (select nullif(trim(p.notes), '') from public.events p where p.id = ev.parent_id and p.church_id = ev.church_id),
           nullif(trim(ev.notes), '')), '')
$$;
revoke execute on function public.event_notes(public.events) from public, anon, authenticated;

-- True when the current user's volunteer card is on one of this big event's shifts (so they can see it).
create or replace function public.has_my_shift(e uuid, c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.events s join public.assignments a on a.event_id = s.id
                  where s.parent_id = e and s.church_id = c and a.volunteer_id = public.my_volunteer_id(c))
$$;

-- ---------------------------------------------------------------------------
-- Functions the app calls
-- ---------------------------------------------------------------------------

-- Called after every sign-in: accepts any email invitations, and links paper cards
-- (typed in by staff with this email) at the churches the person belongs to.
create or replace function public.sync_me() returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  my_email text := (select lower(email) from auth.users where id = auth.uid());
  inv record;
begin
  if me is null or coalesce(my_email, '') = '' then return; end if;
  for inv in select * from public.invites where email = my_email loop
    insert into public.memberships (church_id, user_id, role) values (inv.church_id, me, inv.role)
    on conflict (church_id, user_id) do update set role = excluded.role
      where public.memberships.role = 'volunteer'
         or (public.memberships.role = 'coordinator' and excluded.role = 'admin');
    delete from public.invites where id = inv.id;
  end loop;
  update public.volunteers v set user_id = me
   where v.user_id is null and lower(v.email) = my_email
     and exists (select 1 from public.memberships m where m.church_id = v.church_id and m.user_id = me)
     and not exists (select 1 from public.volunteers o where o.church_id = v.church_id and o.user_id = me)
     and v.id = (select id from public.volunteers x where x.church_id = v.church_id and x.user_id is null
                  and lower(x.email) = my_email order by created_at limit 1);
end;
$$;

-- Joins the church behind a link like /#/c/st-marys as a volunteer (or the invited role).
create or replace function public.join_church(church_slug text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  select id into c from public.churches where slug = lower(church_slug) and active;
  if c is null then raise exception 'That church link is not valid'; end if;
  insert into public.memberships (church_id, user_id, role) values (c, auth.uid(), 'volunteer')
  on conflict do nothing;
  perform public.sync_me();
  return c;
end;
$$;

-- Platform owner: add a church and invite its first admin.
create or replace function public.create_church(church_slug text, name text, admin_email text) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; e text := lower(trim(admin_email));
begin
  if not public.is_platform_admin() then raise exception 'Only the platform owner can add churches'; end if;
  insert into public.churches (slug, org_name) values (lower(trim(church_slug)), trim(name)) returning id into c;
  if e <> '' then
    insert into public.invites (church_id, email, role) values (c, e, 'admin');
    -- if that person already has an account, make them admin right away
    insert into public.memberships (church_id, user_id, role)
      select c, u.id, 'admin' from auth.users u where lower(u.email) = e
    on conflict (church_id, user_id) do update set role = 'admin';
    delete from public.invites where church_id = c and email = e
      and exists (select 1 from auth.users u where lower(u.email) = e);
    perform public.queue_invite_email(c, e, 'admin', exists (select 1 from auth.users u where lower(u.email) = e));
  end if;
  return c;
end;
$$;

-- Church admin: invite someone by email with a role. Applied now if they already have an account.
create or replace function public.invite_to_church(c uuid, invite_email text, invite_role text) returns text
language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(invite_email)); uid uuid;
begin
  if not public.is_church_admin(c) then raise exception 'Only a church admin can invite people'; end if;
  if invite_role not in ('volunteer', 'coordinator', 'admin') then raise exception 'Unknown role'; end if;
  select id into uid from auth.users where lower(email) = e;
  if uid is not null then
    insert into public.memberships (church_id, user_id, role) values (c, uid, invite_role)
    on conflict (church_id, user_id) do update set role = excluded.role;
    perform public.queue_invite_email(c, e, invite_role, true);
    return 'added';
  end if;
  insert into public.invites (church_id, email, role) values (c, e, invite_role)
  on conflict (church_id, email) do update set role = excluded.role;
  -- email them the church's link, so nobody has to send it by hand
  perform public.queue_invite_email(c, e, invite_role, false);
  return 'invited';
end;
$$;

-- Volunteer: "I can't make it" for one of their own upcoming events. Frees the spot and puts a
-- follow-up on the coordinators' list (assigned to whoever created the event, if they're still staff).
-- If someone is on the event's waitlist, they get the spot instead, and no follow-up is needed.
create or replace function public.cant_make_it(assignment uuid, reason text default '') returns void
language plpgsql security definer set search_path = public as $$
declare a record; ev public.events; v record; r text := left(trim(coalesce(reason, '')), 500); owner uuid;
begin
  -- lock the event first, then the assignment (the same order as sign_up_for_event, so the two can't deadlock)
  select * into ev from public.events where id = (select event_id from public.assignments where id = assignment) for update;
  select * into a from public.assignments where id = assignment for update;
  if a.id is null or a.volunteer_id is distinct from public.my_volunteer_id(a.church_id) then
    raise exception 'That event isn''t on your schedule';
  end if;
  if a.status <> 'assigned' then raise exception 'You''ve already let us know about this event'; end if;
  if public.event_is_over(ev.date) then raise exception 'This event has already happened'; end if;
  select * into v from public.volunteers where id = a.volunteer_id;
  -- the assignments_backfill trigger moves the next person on the waitlist into the spot
  update public.assignments set status = 'cant_make_it', cant_reason = r, cant_at = now() where id = a.id;
  if public.moved_up_now(ev.id) is not null then return; end if;
  owner := case when public.church_role_of(ev.created_by, a.church_id) in ('coordinator', 'admin') then ev.created_by end;
  insert into public.followups (church_id, volunteer_id, assignment_id, note, due, assigned_to)
  values (a.church_id, a.volunteer_id, a.id,
          'Can''t make it to ' || public.event_title(ev) || coalesce(' (' || to_char(ev.date, 'FMMon FMDD') || ')', '')
            || '. Find someone to fill the spot.' || case when r <> '' then ' They said: "' || r || '"' else '' end,
          current_date, owner);
end;
$$;

-- Volunteer: takes back "I can't make it" while the event is still upcoming. Closes the follow-up it made.
create or replace function public.can_make_it_after_all(assignment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a record; ev record;
begin
  -- lock the event first, then the assignment (the same order as sign_up_for_event, so the two can't deadlock)
  select * into ev from public.events where id = (select event_id from public.assignments where id = assignment) for update;
  select * into a from public.assignments where id = assignment for update;
  if a.id is null or a.volunteer_id is distinct from public.my_volunteer_id(a.church_id) then
    raise exception 'That event isn''t on your schedule';
  end if;
  if a.status <> 'cant_make_it' then return; end if;
  if public.event_is_over(ev.date) then raise exception 'This event has already happened'; end if;
  -- on an event open for sign-up, someone else may have taken the freed spot
  if ev.open_signup and ev.needed is not null and (select count(*) from public.assignments
       where event_id = ev.id and status <> 'cant_make_it') >= ev.needed then
    raise exception 'Sorry, someone else has taken your spot and this event is full now';
  end if;
  -- the assignments_cant_cleared trigger clears the note and closes the follow-up
  update public.assignments set status = 'assigned' where id = a.id;
end;
$$;

-- True once a date has passed everywhere on earth (it's already tomorrow in UTC-12).
-- Churches don't store a time zone, so this is the strictest check that never blocks a same-day event.
create or replace function public.event_is_over(d date) returns boolean
language sql stable as $$
  select d is not null and d < (now() at time zone 'Etc/GMT+12')::date
$$;

-- When a "can't make it" is taken back (by the volunteer, or a coordinator's "Put back on roster"),
-- clear the note and close the "find someone" follow-up it made.
create or replace function public.clear_cant_make_it() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'cant_make_it' and new.status <> 'cant_make_it' then
    new.cant_reason := '';
    new.cant_at := null;
    update public.followups set done = true, done_at = now() where assignment_id = new.id and not done;
  end if;
  return new;
end;
$$;
drop trigger if exists assignments_cant_cleared on public.assignments;
create trigger assignments_cant_cleared before update on public.assignments
  for each row execute function public.clear_cant_make_it();

-- Volunteer: the events open for sign-up that they could join (their church, upcoming, an area they
-- checked or a general event, not already on their schedule unless they said they can't make it), with how many spots are taken.
-- Full events are listed too, so volunteers can see them and join the waitlist; sign_up_for_event refuses them.
-- waiting is how many are on the waitlist, and my_place is this volunteer's place in line (null if not on it).
-- An event they're waiting for stays listed even if a coordinator closes sign-up, so they can leave the waitlist.
drop function if exists public.open_events(uuid);
create function public.open_events(c uuid)
returns table (id uuid, name text, date date, "time" text, place text, area text, needed int, notes text,
               open_signup boolean, taken int, waiting int, my_place int,
               parent_id uuid, sort int, parent_name text, parent_notes text)
language sql stable security definer set search_path = public as $$
  select e.id, e.name, e.date, e.time, e.place, e.area, e.needed, e.notes, e.open_signup,
         (select count(*)::int from public.assignments t where t.event_id = e.id and t.status <> 'cant_make_it'),
         (select count(*)::int from public.waitlist w where w.event_id = e.id),
         (select 1 + (select count(*)::int from public.waitlist w
                       where w.event_id = e.id and (w.created_at, w.id) < (m.created_at, m.id))
            from public.waitlist m where m.event_id = e.id and m.volunteer_id = v.id),
         e.parent_id, e.sort, p.name, p.notes
    from public.events e
    left join public.events p on p.id = e.parent_id
    join public.volunteers v on v.church_id = e.church_id and v.user_id = auth.uid()
   where e.church_id = c and public.church_role(c) is not null and not public.event_is_over(e.date)
     and ((e.open_signup and (e.area is null or e.area = any (v.ministries)))
          or exists (select 1 from public.waitlist m where m.event_id = e.id and m.volunteer_id = v.id))
     -- someone who said "can't make it" still sees it, so they can join the waitlist once it's full
     and not exists (select 1 from public.assignments a where a.event_id = e.id and a.volunteer_id = v.id and a.status <> 'cant_make_it')
     -- a big event with shifts is signed up for one shift at a time (it stays listed for someone still
     -- waiting for the whole event from before it had shifts, so they can leave that waitlist)
     and (not exists (select 1 from public.events k where k.parent_id = e.id)
          or exists (select 1 from public.waitlist m where m.event_id = e.id and m.volunteer_id = v.id))
   order by e.date nulls last, coalesce(p.name, e.name), e.parent_id, e.sort, e.name
$$;

-- The checks for signing up or joining a waitlist. Returns the volunteer's card id.
create or replace function public.signup_checks(ev public.events) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare me uuid;
begin
  if ev.id is null or not public.is_member(ev.church_id) then raise exception 'That event could not be found'; end if;
  me := public.my_volunteer_id(ev.church_id);
  if me is null then raise exception 'Please fill in your volunteer card first'; end if;
  if not ev.open_signup then raise exception 'This event isn''t open for sign-up'; end if;
  if exists (select 1 from public.events s where s.parent_id = ev.id) then
    raise exception 'Please pick one of this event''s shifts to sign up for';
  end if;
  if public.event_is_over(ev.date) then raise exception 'This event has already happened'; end if;
  if ev.area is not null and not exists (select 1 from public.volunteers where id = me and ev.area = any (ministries)) then
    raise exception 'This event is for people who checked %. Add it to your card to sign up.',
      coalesce((select label from public.ministries where church_id = ev.church_id and id = ev.area), ev.area);
  end if;
  return me;
end;
$$;
revoke execute on function public.signup_checks(public.events) from public, anon, authenticated;

-- Volunteer: claim a spot on an event that's open for sign-up. The event row is locked so two people
-- can't take the last spot at the same moment.
create or replace function public.sign_up_for_event(event uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare ev public.events; me uuid; a record; taken int; new_id uuid;
begin
  select * into ev from public.events where id = event for update;
  me := public.signup_checks(ev);
  select * into a from public.assignments where event_id = ev.id and volunteer_id = me for update;
  if a.id is not null and a.status <> 'cant_make_it' then raise exception 'You''re already signed up for this event'; end if;
  select count(*) into taken from public.assignments where event_id = ev.id and status <> 'cant_make_it';
  if ev.needed is not null and taken >= ev.needed then raise exception 'Sorry, this event is full now'; end if;
  if a.id is not null then
    -- they had said they can't make it: put them back (the assignments_cant_cleared trigger closes the follow-up)
    update public.assignments set status = 'assigned' where id = a.id;
    return a.id;
  end if;
  insert into public.assignments (church_id, event_id, volunteer_id, self_signup)
  values (ev.church_id, ev.id, me, true) returning id into new_id;
  return new_id;
end;
$$;

-- Volunteer: join the waitlist of a full event that's open for sign-up. If a spot is free after all,
-- they're signed up instead. Returns 'signed_up' or 'waitlisted'.
create or replace function public.join_waitlist(event uuid) returns text
language plpgsql security definer set search_path = public as $$
declare ev public.events; me uuid; taken int;
begin
  select * into ev from public.events where id = event for update;
  me := public.signup_checks(ev);
  if exists (select 1 from public.assignments where event_id = ev.id and volunteer_id = me and status <> 'cant_make_it') then
    raise exception 'You''re already signed up for this event';
  end if;
  if exists (select 1 from public.waitlist where event_id = ev.id and volunteer_id = me) then return 'waitlisted'; end if;
  select count(*) into taken from public.assignments where event_id = ev.id and status <> 'cant_make_it';
  if ev.needed is null or taken < ev.needed then
    perform public.sign_up_for_event(ev.id);
    return 'signed_up';
  end if;
  insert into public.waitlist (church_id, event_id, volunteer_id) values (ev.church_id, ev.id, me);
  return 'waitlisted';
end;
$$;

-- Volunteer: take themselves off an event's waitlist.
create or replace function public.leave_waitlist(event uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.waitlist w where w.event_id = event and w.volunteer_id = public.my_volunteer_id(w.church_id)
$$;

-- Fills an event's open spots from its waitlist, first come first served: each person is put on the
-- roster (and emailed, see queue_moved_up_email). Only for upcoming events that are open for sign-up.
-- Runs on its own when a spot opens; the app never calls it.
create or replace function public.fill_from_waitlist(e uuid) returns int
language plpgsql security definer set search_path = public as $$
declare ev public.events; w public.waitlist; n int := 0; moved uuid;
begin
  select * into ev from public.events where id = e for update;
  if not found or not ev.open_signup or public.event_is_over(ev.date) then return 0; end if;
  -- a big event with shifts fills its shifts, never itself (anyone still waiting for the whole event is
  -- shown to coordinators, who put them on a shift)
  if exists (select 1 from public.events k where k.parent_id = ev.id) then return 0; end if;
  loop
    exit when ev.needed is not null and (select count(*) from public.assignments
                                          where event_id = ev.id and status <> 'cant_make_it') >= ev.needed;
    -- claim the first person in line (they may be leaving or being removed at this very moment)
    delete from public.waitlist where id = (select id from public.waitlist where event_id = ev.id
                                             order by created_at, id limit 1 for update skip locked)
    returning * into w;
    exit when not found;
    -- someone no longer in the church loses their place
    if exists (select 1 from public.volunteers v where v.id = w.volunteer_id and v.user_id is not null
                 and public.church_role_of(v.user_id, ev.church_id) is null) then
      continue;
    end if;
    moved := null;
    -- they may still be on the event from before, marked "can't make it"
    update public.assignments set status = 'assigned', from_waitlist_at = now()
     where event_id = ev.id and volunteer_id = w.volunteer_id returning id into moved;
    if moved is null then
      insert into public.assignments (church_id, event_id, volunteer_id, self_signup, from_waitlist_at)
      values (ev.church_id, ev.id, w.volunteer_id, true, now());
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.fill_from_waitlist(uuid) from public, anon, authenticated;

-- The names of whoever was just moved up from this event's waitlist (in this same transaction), or null.
create or replace function public.moved_up_now(e uuid) returns text
language sql stable security definer set search_path = public as $$
  select string_agg(v.name, ' and ' order by a.created_at)
    from public.assignments a join public.volunteers v on v.id = a.volunteer_id
   where a.event_id = e and a.status = 'assigned' and a.from_waitlist_at = now()
$$;
revoke execute on function public.moved_up_now(uuid) from public, anon, authenticated;

-- Someone put on the roster leaves the waitlist. A spot that opens (they can't make it, or are taken
-- off the roster) goes to the next person waiting.
create or replace function public.assignments_waitlist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'cant_make_it' then perform public.fill_from_waitlist(old.event_id); end if;
    return null;
  end if;
  if new.status <> 'cant_make_it' then
    delete from public.waitlist where event_id = new.event_id and volunteer_id = new.volunteer_id;
  elsif tg_op = 'UPDATE' and old.status <> 'cant_make_it' then
    perform public.fill_from_waitlist(new.event_id);
  end if;
  return null;
end;
$$;
-- named to run before assignments_cant_alert, so the alert can say who got the spot
drop trigger if exists assignments_backfill on public.assignments;
create trigger assignments_backfill after insert or delete or update of status on public.assignments
  for each row execute function public.assignments_waitlist();

-- More spots (or sign-up opened again) fills them from the waitlist.
create or replace function public.events_waitlist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.needed, new.open_signup, new.date) is distinct from (old.needed, old.open_signup, old.date) then
    perform public.fill_from_waitlist(new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists events_backfill on public.events;
create trigger events_backfill after update on public.events
  for each row execute function public.events_waitlist();

-- Coordinator roster changes. They lock the event before the assignment, the same order as
-- cant_make_it and sign-up, so a coordinator and a volunteer acting on the same event at the same
-- moment wait for each other instead of deadlocking (a spot that opens may move someone up).
create or replace function public.set_attendance(assignment uuid, new_status text) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid; e uuid;
begin
  select church_id, event_id into c, e from public.assignments where id = assignment;
  if c is null or not public.is_staff(c) then raise exception 'Only coordinators can do that'; end if;
  perform 1 from public.events where id = e for update;
  update public.assignments set status = new_status where id = assignment;
end;
$$;

create or replace function public.remove_from_roster(assignment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid; e uuid;
begin
  select church_id, event_id into c, e from public.assignments where id = assignment;
  if c is null then return; end if;
  if not public.is_staff(c) then raise exception 'Only coordinators can do that'; end if;
  perform 1 from public.events where id = e for update;
  delete from public.assignments where id = assignment;
end;
$$;

-- Deleting a volunteer takes them off every roster, so lock those events first (in a fixed order).
create or replace function public.delete_volunteer(volunteer uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  select church_id into c from public.volunteers where id = volunteer;
  if c is null then return; end if;
  if not public.is_staff(c) then raise exception 'Only coordinators can do that'; end if;
  perform 1 from public.events where id in (select event_id from public.assignments where volunteer_id = volunteer)
    order by id for update;
  delete from public.volunteers where id = volunteer;
end;
$$;

-- Coordinator: copy an event to a new date, with all its jobs and shifts (say, next year's picnic).
-- Nobody is on the copy's rosters, and sign-up starts closed so it can be checked first.
-- Runs with the caller's own access rules, so only staff of that church can copy its events.
create or replace function public.copy_event(source uuid, new_date date, new_name text default null) returns uuid
language plpgsql set search_path = public as $$
declare ev public.events; new_id uuid;
begin
  select * into ev from public.events where id = source;
  if ev.id is null or not public.is_staff(ev.church_id) then raise exception 'That event could not be found'; end if;
  if ev.parent_id is not null then raise exception 'Copy the whole event, not one of its shifts'; end if;
  insert into public.events (church_id, name, date, time, place, area, needed, notes, open_signup, hours)
  values (ev.church_id, coalesce(nullif(trim(new_name), ''), ev.name), new_date, ev.time, ev.place, ev.area, ev.needed, ev.notes, false, ev.hours)
  returning id into new_id;
  insert into public.events (church_id, parent_id, name, time, needed, notes, sort, hours)
  select s.church_id, new_id, s.name, s.time, s.needed, s.notes, s.sort, s.hours from public.events s where s.parent_id = ev.id;
  return new_id;
end;
$$;
revoke execute on function public.copy_event(uuid, date, text) from public, anon;
grant execute on function public.copy_event(uuid, date, text) to authenticated;

-- Coordinator: save one job of a big event in one go: its name and notes, and its shifts. shifts is a
-- list like [{"id": "...", "time": "12-3", "needed": 2}, {"time": "3-6", "needed": 2}]: rows with an id are
-- updated, rows without one are added, and the job's shifts left out are deleted (with their rosters).
-- old_name is the job's current name ('' for a new job). Everything is saved or nothing is.
-- Runs with the caller's own access rules, so only staff of that church can change it.
create or replace function public.save_job(event uuid, old_name text, job_name text, job_notes text, shifts jsonb) returns void
language plpgsql set search_path = public as $$
declare p public.events; base int; i int := 0; r jsonb; keep uuid[];
begin
  select * into p from public.events where id = event for update;
  if p.id is null or not public.is_staff(p.church_id) then raise exception 'That event could not be found'; end if;
  if p.parent_id is not null then raise exception 'A shift can''t have shifts of its own'; end if;
  if length(trim(coalesce(job_name, ''))) = 0 then raise exception 'Give the job a name'; end if;
  select array_agg((x ->> 'id')::uuid) into keep from jsonb_array_elements(shifts) x where x ? 'id';
  -- the job keeps its place in the list; a new job goes after the others
  select coalesce(min(sort) filter (where lower(trim(name)) = lower(trim(old_name)) and trim(old_name) <> ''),
                  max(sort) + 1, 1) into base
    from public.events where parent_id = p.id;
  delete from public.events
   where parent_id = p.id and trim(old_name) <> '' and lower(trim(name)) = lower(trim(old_name))
     and not (id = any (coalesce(keep, '{}')));
  for r in select * from jsonb_array_elements(shifts) loop
    if r ? 'id' then
      update public.events set name = trim(job_name), notes = trim(coalesce(job_notes, '')), time = trim(coalesce(r ->> 'time', '')),
             needed = nullif((r ->> 'needed')::int, 0), sort = base + i
       where id = (r ->> 'id')::uuid and parent_id = p.id;
      if not found then raise exception 'That shift could not be found'; end if;
    else
      insert into public.events (church_id, parent_id, name, notes, time, needed, sort)
      values (p.church_id, p.id, trim(job_name), trim(coalesce(job_notes, '')), trim(coalesce(r ->> 'time', '')),
              nullif((r ->> 'needed')::int, 0), base + i);
    end if;
    i := i + 1;
  end loop;
end;
$$;
revoke execute on function public.save_job(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.save_job(uuid, text, text, text, jsonb) to authenticated;

-- Someone else's role at a church (for the functions above; not callable by the app).
create or replace function public.church_role_of(u uuid, c uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from public.memberships where church_id = c and user_id = u
$$;
revoke execute on function public.church_role_of(uuid, uuid) from public, anon, authenticated;

-- The name and look of the one church behind a link like /#/c/st-marys, for its sign-in page.
create or replace function public.church_by_slug(church_slug text)
returns table (id uuid, slug text, org_name text, app_title text, tagline text,
               primary_color text, accent_color text, logo text, active boolean)
language sql stable security definer set search_path = public as $$
  select c.id, c.slug, c.org_name, c.app_title, c.tagline, c.primary_color, c.accent_color, c.logo, c.active
  from public.churches c where c.slug = lower(trim(church_slug))
$$;
revoke execute on function public.church_by_slug(text) from public;
grant execute on function public.church_by_slug(text) to anon, authenticated;

revoke execute on function public.sync_me() from public, anon;
revoke execute on function public.join_church(text) from public, anon;
revoke execute on function public.create_church(text, text, text) from public, anon;
revoke execute on function public.invite_to_church(uuid, text, text) from public, anon;
revoke execute on function public.cant_make_it(uuid, text) from public, anon;
revoke execute on function public.can_make_it_after_all(uuid) from public, anon;
grant execute on function public.cant_make_it(uuid, text) to authenticated;
grant execute on function public.can_make_it_after_all(uuid) to authenticated;
revoke execute on function public.open_events(uuid) from public, anon;
revoke execute on function public.sign_up_for_event(uuid) from public, anon;
grant execute on function public.open_events(uuid) to authenticated;
grant execute on function public.sign_up_for_event(uuid) to authenticated;
revoke execute on function public.join_waitlist(uuid) from public, anon;
revoke execute on function public.leave_waitlist(uuid) from public, anon;
grant execute on function public.join_waitlist(uuid) to authenticated;
grant execute on function public.leave_waitlist(uuid) to authenticated;
revoke execute on function public.set_attendance(uuid, text) from public, anon;
revoke execute on function public.remove_from_roster(uuid) from public, anon;
revoke execute on function public.delete_volunteer(uuid) from public, anon;
grant execute on function public.set_attendance(uuid, text) to authenticated;
grant execute on function public.remove_from_roster(uuid) to authenticated;
grant execute on function public.delete_volunteer(uuid) to authenticated;
grant execute on function public.sync_me() to authenticated;
grant execute on function public.join_church(text) to authenticated;
grant execute on function public.create_church(text, text, text) to authenticated;
grant execute on function public.invite_to_church(uuid, text, text) to authenticated;

-- Coordinator: make an event repeat every week through a date. Adds a copy of the series' latest week
-- (same name, time, place, area, spots, notes, sign-up setting, and jobs and shifts, but nobody on them)
-- on each following week up to and including the date, using copy_event. The first call turns the event into a series. Calling it
-- again on any week of the series adds more weeks after the last one. Returns how many weeks were added.
create or replace function public.repeat_weekly(event uuid, until date) returns int
language plpgsql security invoker set search_path = public as $$
declare ev record; sid uuid; d date; n int := 0; new_id uuid;
begin
  select * into ev from public.events where id = event for update;
  if ev.id is null or not public.is_staff(ev.church_id) then raise exception 'That event could not be found'; end if;
  if ev.parent_id is not null then raise exception 'Repeat the whole event, not one of its shifts'; end if;
  if ev.date is null then raise exception 'Give the event a date first, so the app knows which day it repeats on'; end if;
  sid := coalesce(ev.series_id, gen_random_uuid());
  if ev.series_id is null then update public.events set series_id = sid where id = ev.id; end if;
  -- one extension of a series at a time, even when started from different weeks
  perform pg_advisory_xact_lock(hashtextextended('repeat_weekly:' || sid::text, 0));
  -- copy the latest week, so changes made to "this and later weeks" carry on
  select * into ev from public.events where church_id = ev.church_id and series_id = sid and parent_id is null
   order by date desc nulls last, created_at desc limit 1;
  if until > ev.date + 371 then raise exception 'Add up to a year of weeks at a time'; end if;
  d := ev.date + 7;
  while d <= until loop
    new_id := public.copy_event(ev.id, d, ev.name);
    -- a copy starts closed for sign-up; a new week keeps the series' setting (its shifts follow along)
    update public.events set series_id = sid, open_signup = ev.open_signup where id = new_id;
    n := n + 1;
    d := d + 7;
  end loop;
  return n;
end;
$$;
revoke execute on function public.repeat_weekly(uuid, date) from public, anon;
grant execute on function public.repeat_weekly(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles', 'churches', 'memberships', 'invites', 'ministries', 'volunteers',
                           'volunteer_notes', 'events', 'assignments', 'followups', 'waitlist'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- profiles
drop policy if exists "profiles: read" on public.profiles;
create policy "profiles: read" on public.profiles
  for select to authenticated using (public.can_see_profile(id));
drop policy if exists "profiles: platform owner updates" on public.profiles;
create policy "profiles: platform owner updates" on public.profiles
  for update to authenticated using (public.is_platform_admin()) with check (public.is_platform_admin());

-- churches: anyone can read active churches (the sign-in page shows the church's name and colors)
drop policy if exists "churches: read" on public.churches;
-- Members see only their own churches; only the platform owner sees them all.
create policy "churches: read" on public.churches
  for select to authenticated using (public.is_member(id));
drop policy if exists "churches: admin updates" on public.churches;
create policy "churches: admin updates" on public.churches
  for update to authenticated using (public.is_church_admin(id)) with check (public.is_church_admin(id));
drop policy if exists "churches: platform owner inserts" on public.churches;
create policy "churches: platform owner inserts" on public.churches
  for insert to authenticated with check (public.is_platform_admin());
drop policy if exists "churches: platform owner deletes" on public.churches;
create policy "churches: platform owner deletes" on public.churches
  for delete to authenticated using (public.is_platform_admin());

-- memberships: see your own and, as staff, your church's; admins change roles
drop policy if exists "memberships: read" on public.memberships;
create policy "memberships: read" on public.memberships
  for select to authenticated using (user_id = auth.uid() or public.is_staff(church_id));
drop policy if exists "memberships: admin manages" on public.memberships;
create policy "memberships: admin manages" on public.memberships
  for all to authenticated using (public.is_church_admin(church_id)) with check (public.is_church_admin(church_id));

-- invites
drop policy if exists "invites: staff read" on public.invites;
create policy "invites: staff read" on public.invites
  for select to authenticated using (public.is_staff(church_id));
drop policy if exists "invites: admin manages" on public.invites;
create policy "invites: admin manages" on public.invites
  for all to authenticated using (public.is_church_admin(church_id)) with check (public.is_church_admin(church_id));

-- ministries
drop policy if exists "ministries: members read" on public.ministries;
create policy "ministries: members read" on public.ministries
  for select to authenticated using (public.is_member(church_id));
drop policy if exists "ministries: staff write" on public.ministries;
create policy "ministries: staff write" on public.ministries
  for all to authenticated using (public.is_staff(church_id)) with check (public.is_staff(church_id));

-- volunteers
drop policy if exists "volunteers: read" on public.volunteers;
create policy "volunteers: read" on public.volunteers
  for select to authenticated using (user_id = auth.uid() or public.is_staff(church_id));
drop policy if exists "volunteers: create" on public.volunteers;
create policy "volunteers: create" on public.volunteers
  for insert to authenticated with check (
    public.is_staff(church_id)
    or (public.church_role(church_id) is not null and user_id = auth.uid() and public.my_volunteer_id(church_id) is null));
drop policy if exists "volunteers: update" on public.volunteers;
create policy "volunteers: update" on public.volunteers
  for update to authenticated
  using (user_id = auth.uid() or public.is_staff(church_id))
  with check (user_id = auth.uid() or public.is_staff(church_id));
drop policy if exists "volunteers: staff delete" on public.volunteers;
create policy "volunteers: staff delete" on public.volunteers
  for delete to authenticated using (public.is_staff(church_id));

-- staff-only tables
drop policy if exists "volunteer_notes: staff" on public.volunteer_notes;
create policy "volunteer_notes: staff" on public.volunteer_notes
  for all to authenticated using (public.is_staff(church_id)) with check (public.is_staff(church_id));
drop policy if exists "followups: staff" on public.followups;
create policy "followups: staff" on public.followups
  for all to authenticated using (public.is_staff(church_id)) with check (public.is_staff(church_id));

-- events: staff see all of their church's; a volunteer sees the ones they're assigned to
drop policy if exists "events: read" on public.events;
create policy "events: read" on public.events
  for select to authenticated using (
    public.is_staff(church_id)
    or exists (select 1 from public.assignments a
                where a.event_id = events.id and a.volunteer_id = public.my_volunteer_id(events.church_id))
    -- the big event that a volunteer's shift belongs to
    or public.has_my_shift(events.id, events.church_id));
drop policy if exists "events: staff write" on public.events;
create policy "events: staff write" on public.events
  for all to authenticated using (public.is_staff(church_id)) with check (public.is_staff(church_id));

-- assignments
drop policy if exists "assignments: read" on public.assignments;
create policy "assignments: read" on public.assignments
  for select to authenticated using (public.is_staff(church_id) or volunteer_id = public.my_volunteer_id(church_id));
drop policy if exists "assignments: staff write" on public.assignments;
create policy "assignments: staff write" on public.assignments
  for all to authenticated using (public.is_staff(church_id)) with check (public.is_staff(church_id));

-- waitlist: staff see and manage their church's; a volunteer sees their own places in line
-- (they join and leave through join_waitlist and leave_waitlist)
drop policy if exists "waitlist: read" on public.waitlist;
create policy "waitlist: read" on public.waitlist
  for select to authenticated using (public.is_staff(church_id) or volunteer_id = public.my_volunteer_id(church_id));
drop policy if exists "waitlist: staff write" on public.waitlist;
create policy "waitlist: staff write" on public.waitlist
  for all to authenticated using (public.is_staff(church_id)) with check (public.is_staff(church_id));

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
-- Visitors never list churches. A church link looks up that one church through church_by_slug().
revoke select on public.churches from anon;

-- ---------------------------------------------------------------------------
-- Emails: reminders before events, an alert when someone can't make it, a note to someone
-- moved up from a waitlist, and an invitation with the church's link when someone is invited
-- ---------------------------------------------------------------------------
-- The database writes each email into email_outbox. Nothing is actually sent until
-- supabase/email-setup.sql has been run once with an email service key (see the README).
-- Until then the emails just wait in the outbox, and coordinators can see them under Manage -> Emails.

-- How many days ahead volunteers get their reminder. 0 turns reminders off for that church.
alter table public.churches add column if not exists reminder_days int not null default 2
  check (reminder_days between 0 and 14);

-- One row for the whole site: where emails come from and the site's address for links.
-- email-setup.sql fills it in. Nobody can read it from the app.
create table if not exists public.email_settings (
  id boolean primary key default true check (id),
  from_address text not null default '',
  site_url text not null default 'https://vmottau.github.io/PowerOfYes/'
);
insert into public.email_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  church_id uuid not null references public.churches (id) on delete cascade,
  kind text not null check (kind in ('reminder', 'cant_make_it')),
  assignment_id uuid references public.assignments (id) on delete set null,
  -- the same email is never queued twice (see the keys used below)
  dedupe_key text not null unique,
  to_email text not null,
  reply_to text not null default '',
  subject text not null,
  body text not null,
  -- waiting -> sending -> sent, or failed after several tries, or cancelled when it no longer applies
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'sent', 'failed', 'cancelled')),
  attempts int not null default 0,
  request_id bigint,
  sending_at timestamptz,
  error text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
-- for a "can't make it" alert: which time they pressed it (pressing it again later is a new alert)
alter table public.email_outbox add column if not exists cant_at timestamptz;
-- Added for the waitlist: "a spot opened up for you" emails.
alter table public.email_outbox drop constraint if exists email_outbox_kind_check;
-- Added for invitations: "you've been invited" emails with the church's link.
alter table public.email_outbox add constraint email_outbox_kind_check check (kind in ('reminder', 'cant_make_it', 'waitlist', 'invite'));
create index if not exists email_outbox_status_idx on public.email_outbox (status, created_at);
create index if not exists email_outbox_church_idx on public.email_outbox (church_id, created_at desc);

create or replace function public.email_ok(e text) returns boolean
language sql immutable as $$
  select coalesce(trim(e) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$', false)
$$;

create or replace function public.email_date(d date) returns text
language sql immutable as $$
  select to_char(d, 'FMDay, FMMonth FMDD')
$$;

-- The event's details as lines of an email.
create or replace function public.email_event_lines(ev public.events) returns text
language sql stable as $$
  select public.event_title(ev)
    || E'\nWhen: ' || coalesce(public.email_date(ev.date), 'date to be announced')
                   || case when trim(ev.time) <> '' then ', ' || trim(ev.time) else '' end
    || case when trim(ev.place) <> '' then E'\nWhere: ' || trim(ev.place) else '' end
    || coalesce(E'\nNotes: ' || public.event_notes(ev), '')
$$;

create or replace function public.email_church_link(c public.churches) returns text
language sql stable security definer set search_path = public as $$
  select rtrim(coalesce((select nullif(trim(site_url), '') from public.email_settings),
                        'https://vmottau.github.io/PowerOfYes/'), '/') || '/#/c/' || c.slug
$$;

-- Every reminder that should go out (or still go out) right now, with its current wording.
-- An event counts while it's today or later; queue_reminders() picks the ones inside each church's window.
create or replace function public.reminder_candidates()
returns table (church_id uuid, assignment_id uuid, dedupe_key text, to_email text, reply_to text,
               subject text, body text, event_date date, reminder_days int)
language sql stable security definer set search_path = public as $$
  select a.church_id, a.id,
         -- a new date gets a new reminder
         'reminder:' || a.id || ':' || ev.date,
         lower(trim(v.email)),
         case when public.church_role_of(ev.created_by, a.church_id) in ('coordinator', 'admin')
              then coalesce((select p.email from public.profiles p where p.id = ev.created_by), '') else '' end,
         'Reminder: ' || public.event_title(ev) || ' on ' || public.email_date(ev.date),
         'Hi ' || split_part(trim(v.name), ' ', 1) || E',\n\n'
           || E'Thank you for volunteering! This is a reminder that you''re signed up for:\n\n'
           || public.email_event_lines(ev) || E'\n\n'
           || E'If you can''t make it, please let us know so we can find someone else. Open your card and press "Can''t make it":\n'
           || public.email_church_link(c) || E'\n\n'
           || 'See you there,' || E'\n' || c.org_name,
         ev.date, c.reminder_days
  from public.assignments a
  join public.events ev on ev.id = a.event_id
  join public.volunteers v on v.id = a.volunteer_id
  join public.churches c on c.id = a.church_id
  where a.status = 'assigned' and c.active and c.reminder_days > 0
    and ev.date >= current_date and public.email_ok(v.email)
$$;
revoke execute on function public.reminder_candidates() from public, anon, authenticated;

-- Queues a reminder for every volunteer on an event coming up within their church's reminder window
-- (by default the next 2 days). Runs once a day. Someone assigned late still gets one on the next run,
-- and a reminder that was cancelled (say they were taken off and put back) is queued again.
create or replace function public.queue_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.email_outbox as o (church_id, kind, assignment_id, dedupe_key, to_email, reply_to, subject, body)
  select r.church_id, 'reminder', r.assignment_id, r.dedupe_key, r.to_email, r.reply_to, r.subject, r.body
  from public.reminder_candidates() r
  where r.event_date > current_date and r.event_date <= current_date + r.reminder_days
  on conflict (dedupe_key) do update
    set status = 'waiting', attempts = 0, error = '', request_id = null, sending_at = null, created_at = now(),
        to_email = excluded.to_email, reply_to = excluded.reply_to, subject = excluded.subject, body = excluded.body
    where o.status = 'cancelled';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.queue_reminders() from public, anon, authenticated;

-- When a volunteer says they can't make it, email whoever created the event (if they're still a
-- coordinator or admin there), otherwise the church's admins. Taking it back cancels an unsent alert.
create or replace function public.queue_cant_make_it_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare ev public.events; v public.volunteers; c public.churches; owner uuid; filled text;
begin
  if new.status = 'cant_make_it' and old.status is distinct from 'cant_make_it' then
    select * into ev from public.events where id = new.event_id;
    -- who got the spot from the waitlist, if anyone (the assignments_backfill trigger ran just before this one)
    filled := public.moved_up_now(new.event_id);
    -- the event's creator, if they're still staff here and have an email address
    select p.id into owner from public.profiles p
     where p.id = ev.created_by and public.email_ok(p.email)
       and public.church_role_of(ev.created_by, new.church_id) in ('coordinator', 'admin');
    select * into v from public.volunteers where id = new.volunteer_id;
    select * into c from public.churches where id = new.church_id;
    insert into public.email_outbox (church_id, kind, assignment_id, cant_at, dedupe_key, to_email, reply_to, subject, body)
    select new.church_id, 'cant_make_it', new.id, new.cant_at,
           'cant:' || new.id || ':' || coalesce(new.cant_at, now()) || ':' || r.email,
           r.email,
           case when public.email_ok(v.email) then lower(trim(v.email)) else '' end,
           v.name || ' can''t make it to ' || public.event_title(ev) || coalesce(' (' || to_char(ev.date, 'FMMon FMDD') || ')', ''),
           v.name || E' let us know they can''t make it to:\n\n'
             || public.email_event_lines(ev) || E'\n\n'
             || case when trim(new.cant_reason) <> '' then 'They said: "' || trim(new.cant_reason) || E'"\n\n' else '' end
             || case when filled is not null
                  then 'Their spot went to ' || filled || E', who was next on the waitlist. We emailed them to let them know.\n'
                  else E'Their spot is open again, and there''s a follow-up on your list to find someone else.\n' end
             || case when trim(v.phone) <> '' or public.email_ok(v.email) then
                  'You can reach ' || split_part(trim(v.name), ' ', 1) || ' at '
                  || concat_ws(' or ', nullif(trim(v.phone), ''), case when public.email_ok(v.email) then lower(trim(v.email)) end)
                  || '.' || case when public.email_ok(v.email) then ' Replying to this email goes to them.' else '' end
                  || E'\n' else '' end
             || E'\n' || public.email_church_link(c)
    from (
      select distinct lower(trim(p.email)) as email from public.profiles p
      where public.email_ok(p.email) and (p.id = owner or (owner is null and p.id in (
        select m.user_id from public.memberships m where m.church_id = new.church_id and m.role = 'admin')))
    ) r
    on conflict (dedupe_key) do nothing;
  elsif old.status = 'cant_make_it' and new.status <> 'cant_make_it' then
    update public.email_outbox set status = 'cancelled', error = 'They said they can make it after all'
     where assignment_id = new.id and kind = 'cant_make_it' and status = 'waiting';
  end if;
  return new;
end;
$$;
drop trigger if exists assignments_cant_alert on public.assignments;
create trigger assignments_cant_alert after update of status on public.assignments
  for each row execute function public.queue_cant_make_it_alert();

-- When someone is moved up from a waitlist onto the roster, email them that they have a spot.
create or replace function public.queue_moved_up_email() returns trigger
language plpgsql security definer set search_path = public as $$
declare ev public.events; v public.volunteers; c public.churches;
begin
  if new.from_waitlist_at is not null and (tg_op = 'INSERT' or new.from_waitlist_at is distinct from old.from_waitlist_at) then
    select * into ev from public.events where id = new.event_id;
    select * into v from public.volunteers where id = new.volunteer_id;
    select * into c from public.churches where id = new.church_id;
    if not public.email_ok(v.email) or not c.active then return new; end if;
    insert into public.email_outbox (church_id, kind, assignment_id, dedupe_key, to_email, reply_to, subject, body)
    values (new.church_id, 'waitlist', new.id, 'waitlist:' || new.id || ':' || new.from_waitlist_at,
            lower(trim(v.email)),
            case when public.church_role_of(ev.created_by, new.church_id) in ('coordinator', 'admin')
                 then coalesce((select p.email from public.profiles p where p.id = ev.created_by), '') else '' end,
            'A spot opened up for you: ' || public.event_title(ev) || coalesce(' (' || to_char(ev.date, 'FMMon FMDD') || ')', ''),
            'Hi ' || split_part(trim(v.name), ' ', 1) || E',\n\n'
              || E'Good news! A spot opened up, so you''ve been moved from the waitlist onto the schedule for:\n\n'
              || public.email_event_lines(ev) || E'\n\n'
              || E'If you can''t make it anymore, please let us know so the next person can have the spot. Open your card and press "Can''t make it":\n'
              || public.email_church_link(c) || E'\n\n'
              || 'Thank you,' || E'\n' || c.org_name)
    on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;
drop trigger if exists assignments_moved_up_email on public.assignments;
create trigger assignments_moved_up_email after insert or update of from_waitlist_at on public.assignments
  for each row execute function public.queue_moved_up_email();

-- When an admin invites someone (Manage -> People & roles), or the platform owner adds a church's admin,
-- email them the church's link and how to sign in. already_member: they have an account and the role
-- applies right away. Pressing Send invite again sends a fresh email, unless one is still waiting to go out,
-- which is just updated (so a double click doesn't send two).
create or replace function public.queue_invite_email(c uuid, invite_email text, invite_role text, already_member boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  ch public.churches; e text := lower(trim(invite_email));
  inviter text; reply text; role_name text; role_what text; subj text; msg text;
begin
  select * into ch from public.churches where id = c;
  -- (sent for a paused church too: an invitation still works there, and the person was told it's coming)
  if ch.id is null or not public.email_ok(e) then return; end if;
  -- who's inviting: their name on their volunteer card here, if they have one
  select nullif(trim(v.name), '') into inviter from public.volunteers v
   where v.church_id = c and v.user_id = auth.uid() order by v.created_at limit 1;
  select case when public.email_ok(p.email) then lower(trim(p.email)) else '' end into reply
    from public.profiles p where p.id = auth.uid();
  role_name := case invite_role when 'admin' then 'a church admin' when 'coordinator' then 'a volunteer coordinator' else 'a volunteer' end;
  role_what := case invite_role
    when 'admin' then E'As a church admin you can do everything a coordinator does, plus invite people and set up the app for ' || ch.org_name || '.'
    when 'coordinator' then E'As a coordinator you can find volunteers by ministry, set up events, assign people and keep track of who served.'
    else E'You can fill in your volunteer card, see where you''re scheduled and sign up for events.' end;
  if already_member then
    subj := 'You''re now ' || role_name || ' in ' || ch.org_name || '''s volunteer app';
    msg := E'Hi,\n\n'
      || coalesce(inviter || ' made you ', 'You''re now ') || role_name || ' in ' || ch.org_name || E'''s volunteer app.\n\n'
      || role_what || E'\n\n'
      || E'Open the app and sign in with this email address (' || e || E') as usual. If it''s already open, reload the page to see your new menu:\n'
      || public.email_church_link(ch) || E'\n\n';
  else
    subj := 'You''re invited to ' || ch.org_name || '''s volunteer app';
    msg := E'Hi,\n\n'
      || coalesce(inviter || ' invited you', 'You''re invited') || ' to join ' || ch.org_name || E'''s volunteer app as ' || role_name || E'.\n\n'
      || role_what || E'\n\n'
      || E'To get started:\n'
      || E'1. Open this link: ' || public.email_church_link(ch) || E'\n'
      || E'2. Type this email address: ' || e || E'\n'
      || E'3. Click "Email me a sign-in link", then open that email and click the link in it.\n\n'
      || E'Please use this same email address, so the app knows it''s you. After that you can set a password if you''d rather not use email links.\n\n';
  end if;
  msg := msg || case when reply <> '' then E'Questions? Just reply to this email.\n\n' else '' end
             || 'Thank you,' || E'\n' || ch.org_name;
  update public.email_outbox set reply_to = coalesce(reply, ''), subject = subj, body = msg
   where church_id = c and kind = 'invite' and to_email = e and status = 'waiting';
  if found then return; end if;
  insert into public.email_outbox (church_id, kind, dedupe_key, to_email, reply_to, subject, body)
  values (c, 'invite', 'invite:' || c || ':' || e || ':' || clock_timestamp(), e, coalesce(reply, ''), subj, msg)
  on conflict (dedupe_key) do nothing;
end;
$$;
revoke execute on function public.queue_invite_email(uuid, text, text, boolean) from public, anon, authenticated;

-- Run just before sending. Unsent reminders get the event's current details, and anything that
-- no longer applies is not sent: a reminder for someone taken off the event, an event that moved or is
-- over, or a church that turned reminders off; an alert for someone who said they can make it after all;
-- a "spot opened up" note for someone no longer on the event; an invitation that was cancelled.
create or replace function public.refresh_queued_emails() returns int
language plpgsql security definer set search_path = public as $$
declare n int; m int;
begin
  update public.email_outbox o
     set to_email = r.to_email, reply_to = r.reply_to, subject = r.subject, body = r.body
    from public.reminder_candidates() r
   where o.kind = 'reminder' and o.status = 'waiting' and r.dedupe_key = o.dedupe_key
     and (o.to_email, o.reply_to, o.subject, o.body) is distinct from (r.to_email, r.reply_to, r.subject, r.body);
  update public.email_outbox o set status = 'cancelled', error = 'No longer needed: taken off the event, the event changed, or reminders were turned off'
   where o.kind = 'reminder' and o.status = 'waiting'
     and not exists (select 1 from public.reminder_candidates() r where r.dedupe_key = o.dedupe_key);
  get diagnostics n = row_count;
  update public.email_outbox o set status = 'cancelled', error = 'They said they can make it after all'
   where o.kind = 'cant_make_it' and o.status = 'waiting'
     and not exists (select 1 from public.assignments a
                      where a.id = o.assignment_id and a.status = 'cant_make_it' and a.cant_at is not distinct from o.cant_at);
  get diagnostics m = row_count;
  n := n + m;
  update public.email_outbox o set status = 'cancelled', error = 'No longer on the event'
   where o.kind = 'waitlist' and o.status = 'waiting'
     and not exists (select 1 from public.assignments a join public.events ev on ev.id = a.event_id
                      where a.id = o.assignment_id and a.status = 'assigned' and not public.event_is_over(ev.date));
  get diagnostics m = row_count;
  n := n + m;
  -- an invitation that was cancelled (and they never joined) before it went out
  update public.email_outbox o set status = 'cancelled', error = 'The invitation was cancelled'
   where o.kind = 'invite' and o.status = 'waiting'
     and not exists (select 1 from public.invites i where i.church_id = o.church_id and i.email = o.to_email)
     and not exists (select 1 from public.memberships m join auth.users u on u.id = m.user_id
                      where m.church_id = o.church_id and lower(u.email) = o.to_email);
  get diagnostics m = row_count;
  return n + m;
end;
$$;
drop function if exists public.cancel_stale_reminders();
revoke execute on function public.refresh_queued_emails() from public, anon, authenticated;

-- Staff can see their church's emails (Manage -> Emails). Only the database itself writes them.
alter table public.email_settings enable row level security;
alter table public.email_outbox enable row level security;
revoke all on public.email_settings from anon, authenticated;
revoke all on public.email_outbox from anon, authenticated;
grant select on public.email_outbox to authenticated;
drop policy if exists "email_outbox: staff read" on public.email_outbox;
create policy "email_outbox: staff read" on public.email_outbox
  for select to authenticated using (public.is_staff(church_id));
