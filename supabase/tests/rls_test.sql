-- Access-rule checks for the multi-church schema. Runs on plain Postgres with a stub auth schema
-- (see auth_stub.sql). Any failure raises an error; the last line prints ALL RLS CHECKS PASSED.
\set ON_ERROR_STOP 1

create or replace function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u, false)
$$;
create or replace function pg_temp.expect(cond boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(cond, false) then raise exception 'FAIL: %', msg; end if;
  raise notice 'ok: %', msg;
end $$;

-- people
insert into auth.users values
 ('00000000-0000-0000-0000-0000000000a0', 'owner@example.org'),
 ('00000000-0000-0000-0000-0000000000a1', 'admin1@example.org'),
 ('00000000-0000-0000-0000-0000000000c1', 'coord1@example.org'),
 ('00000000-0000-0000-0000-0000000000a2', 'admin2@example.org'),
 ('00000000-0000-0000-0000-0000000000b1', 'vol@example.org'),
 ('00000000-0000-0000-0000-0000000000b2', 'card@example.org');
select pg_temp.expect((select is_platform_admin from profiles where email = 'owner@example.org'), 'first account is platform owner');
select pg_temp.expect((select count(*) from profiles where is_platform_admin) = 1, 'only the first account is platform owner');

set role authenticated;

-- platform owner creates two churches
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a0');
select create_church('st-one', 'St. One Parish', 'admin1@example.org');
select create_church('st-two', 'St. Two Parish', 'admin2@example.org');
select pg_temp.expect((select count(*) from ministries) = 22, 'each new church gets the 11 card areas');

-- a non-owner cannot create churches
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin perform create_church('evil', 'Evil', ''); raise exception 'FAIL: admin created a church'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;

-- church 1 admin: invites a coordinator, types in a paper card, makes an event
select pg_temp.expect(church_role((select id from churches where slug = 'st-one')) = 'admin', 'invited admin is admin of church 1');
select invite_to_church((select id from churches where slug = 'st-one'), 'coord1@example.org', 'coordinator');
insert into volunteers (church_id, name, email, ministries, source)
  select id, 'Card Person', 'CARD@example.org', '{pierogies}', 'card' from churches where slug = 'st-one';
insert into volunteer_notes (volunteer_id, church_id, notes) select id, church_id, 'staff note' from volunteers;
insert into events (church_id, name, date, area) select id, 'Pierogi batch', '2030-01-01', 'pierogies' from churches where slug = 'st-one';
select pg_temp.expect((select count(*) from churches) = 1, 'a church admin sees only their own church');

-- church 1 admin cannot touch church 2
do $$ begin
  update churches set org_name = 'Hacked' where slug = 'st-two';
  if found then raise exception 'FAIL: admin 1 edited church 2'; end if;
  begin
    insert into events (church_id, name) select id, 'Sneaky' from church_by_slug('st-two');
    raise exception 'FAIL: admin 1 created an event in church 2';
  exception when insufficient_privilege then null; end;
  begin
    perform invite_to_church((select id from church_by_slug('st-two')), 'x@example.org', 'admin');
    raise exception 'FAIL: admin 1 invited into church 2';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;

-- church 2 admin sees nothing of church 1
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
select pg_temp.expect((select count(*) from volunteers) = 0, 'church 2 admin sees no church 1 volunteers');
select pg_temp.expect((select count(*) from events) = 0, 'church 2 admin sees no church 1 events');
select pg_temp.expect((select count(*) from volunteer_notes) = 0, 'church 2 admin sees no church 1 notes');
select pg_temp.expect((select count(*) from ministries) = 11, 'church 2 admin sees only their own 11 areas');
select pg_temp.expect((select count(*) from profiles) = 1, 'church 2 admin sees only their own profile');

-- coordinator signs in: invite becomes a membership
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select sync_me();
select pg_temp.expect(church_role((select id from churches where slug = 'st-one')) = 'coordinator', 'invite turns into coordinator role');
select pg_temp.expect((select count(*) from volunteers) = 1, 'coordinator sees church 1 volunteers');
insert into assignments (church_id, event_id, volunteer_id)
  select e.church_id, e.id, v.id from events e, volunteers v where v.name = 'Card Person';
insert into followups (church_id, volunteer_id, note) select church_id, id, 'Call them' from volunteers;
do $$ begin
  update memberships set role = 'admin' where user_id = auth.uid();
  if found then raise exception 'FAIL: coordinator promoted self'; end if;
end $$;

-- volunteer joins church 2 by link and fills in a card
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select join_church('st-two');
insert into volunteers (church_id, name, email, contacted, user_id)
  select id, 'Vol One', 'vol@example.org', true, auth.uid() from churches where slug = 'st-two';
select pg_temp.expect((select contacted from volunteers where name = 'Vol One') = false, 'volunteer cannot mark self contacted');
select pg_temp.expect((select count(*) from volunteers) = 1, 'volunteer sees only own card');
do $$ begin
  begin
    insert into volunteers (church_id, name, user_id) select id, 'Second', auth.uid() from churches where slug = 'st-two';
    raise exception 'FAIL: second card in same church';
  exception when insufficient_privilege or unique_violation then null; end;
  begin
    insert into volunteers (church_id, name, user_id) select id, 'Not a member', auth.uid() from church_by_slug('st-one');
    raise exception 'FAIL: card in a church they did not join';
  exception when insufficient_privilege then null; end;
  update volunteers set church_id = (select id from church_by_slug('st-one')) where name = 'Vol One';
end $$;
select pg_temp.expect((select c.slug from volunteers v join churches c on c.id = v.church_id where v.name = 'Vol One') = 'st-two', 'card cannot be moved to another church');
select pg_temp.expect((select count(*) from followups) = 0, 'volunteer sees no follow-ups');
select pg_temp.expect((select count(*) from ministries) = 11, 'volunteer sees their church''s areas');
do $$ begin
  begin perform join_church('nope'); raise exception 'FAIL: joined a fake church'; exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;

-- paper-card person joins church 1: card is linked, sees own assignment but cannot edit attendance
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select join_church('st-one');
select pg_temp.expect((select name from volunteers) = 'Card Person', 'paper card linked on join');
select pg_temp.expect((select count(*) from events) = 1, 'volunteer sees the event they are assigned to');
select pg_temp.expect((select count(*) from volunteer_notes) = 0, 'volunteer cannot read staff notes');
do $$ begin
  update assignments set status = 'attended';
  if found then raise exception 'FAIL: volunteer edited attendance'; end if;
end $$;

-- "Can't make it": a volunteer can only use it on their own assignment, through the function
do $$ begin
  begin
    insert into followups (church_id, volunteer_id, note) select church_id, id, 'sneaky' from volunteers;
    raise exception 'FAIL: volunteer wrote a follow-up directly';
  exception when insufficient_privilege then null; end;
end $$;
select cant_make_it((select id from assignments), 'Out of town');
select pg_temp.expect((select status from assignments) = 'cant_make_it', 'volunteer can say they can''t make it');
select pg_temp.expect((select cant_reason from assignments) = 'Out of town', 'their note is saved');
select pg_temp.expect((select count(*) from followups) = 0, 'volunteer still sees no follow-ups');
do $$ begin
  begin perform cant_make_it((select id from assignments), ''); raise exception 'FAIL: said it twice';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select can_make_it_after_all((select id from assignments));
select pg_temp.expect((select status from assignments) = 'assigned', 'volunteer can take it back');
select cant_make_it((select id from assignments), '');
-- another volunteer cannot use it on someone else's assignment
reset role;
do $$ declare a uuid := (select id from assignments limit 1); begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  begin
    perform cant_make_it(a, '');
    raise exception 'FAIL: volunteer said can''t make it for someone else';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
set role authenticated;
-- the coordinator sees it on the roster and as a follow-up assigned to the event's creator
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((select status from assignments) = 'cant_make_it', 'coordinator sees the volunteer can''t make it');
select pg_temp.expect((select count(*) from followups where assignment_id is not null and not done) = 1, 'one open follow-up for the spot (the taken-back one is closed)');
select pg_temp.expect((select note from followups where assignment_id is not null and not done) like 'Can''t make it to Pierogi batch (Jan 1). Find someone%', 'follow-up says which event');
select pg_temp.expect((select assigned_to from followups where assignment_id is not null and not done) = '00000000-0000-0000-0000-0000000000a1', 'follow-up goes to whoever created the event');
select pg_temp.expect((select count(*) from followups where assignment_id is not null and done) = 1, 'taking it back closed its follow-up');
-- coordinator puts them back on the roster: the note is cleared and the follow-up closed
update assignments set status = 'assigned' where status = 'cant_make_it';
select pg_temp.expect((select cant_reason = '' and cant_at is null from assignments), 'putting them back clears the note');
select pg_temp.expect((select count(*) from followups where assignment_id is not null and not done) = 0, 'putting them back closes the follow-up');
-- Open sign-up: volunteers sign themselves up for events a coordinator opened, until they're full
insert into events (church_id, name, date, area, needed, open_signup)
  select id, 'Open fish fry', '2030-02-01', 'pierogies', 1, true from churches where slug = 'st-one';
insert into events (church_id, name, date, area, open_signup)
  select id, 'Closed event', '2030-02-02', null, false from churches where slug = 'st-one';
insert into events (church_id, name, date, area, open_signup)
  select id, 'Usher open', '2030-02-03', 'greeter-usher', true from churches where slug = 'st-one';
insert into events (church_id, name, date, open_signup)
  select id, 'Old open event', current_date - 3, true from churches where slug = 'st-one';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
insert into events (church_id, name, date, open_signup)
  select id, 'Church two open', '2030-02-04', true from churches where slug = 'st-two';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect((select string_agg(name, ',') from open_events((select id from churches where slug = 'st-one'))) = 'Open fish fry',
  'a volunteer sees only open, upcoming events in an area they checked');
select pg_temp.expect((select taken from open_events((select id from churches where slug = 'st-one'))) = 0, 'open events show how many spots are taken');
select pg_temp.expect((select count(*) from events where name = 'Open fish fry') = 0, 'a volunteer cannot read an open event''s row before signing up');
select pg_temp.expect((select count(*) from open_events((select id from church_by_slug('st-two')))) = 0, 'a volunteer sees no open events at a church they did not join');
select sign_up_for_event((select id from open_events((select id from churches where slug = 'st-one'))));
select pg_temp.expect((select self_signup and status = 'assigned' from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry'), 'a volunteer can sign up for an open event');
select pg_temp.expect((select count(*) from events where name = 'Open fish fry') = 1, 'the event is on their schedule once they sign up');
select pg_temp.expect((select count(*) from open_events((select id from churches where slug = 'st-one'))) = 0, 'an event they signed up for leaves their open list');
reset role;
do $$
declare
  fish uuid := (select id from events where name = 'Open fish fry');
  closed uuid := (select id from events where name = 'Closed event');
  usher uuid := (select id from events where name = 'Usher open');
  old uuid := (select id from events where name = 'Old open event');
  other uuid := (select id from events where name = 'Church two open');
begin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  begin perform sign_up_for_event(fish); raise exception 'FAIL: signed up twice';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform sign_up_for_event(closed); raise exception 'FAIL: signed up for an event not open for sign-up';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform sign_up_for_event(usher); raise exception 'FAIL: signed up for an area they did not check';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform sign_up_for_event(old); raise exception 'FAIL: signed up for a past event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform sign_up_for_event(other); raise exception 'FAIL: signed up at another church';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    insert into assignments (church_id, event_id, volunteer_id)
      values ((select id from church_by_slug('st-one')), usher, public.my_volunteer_id((select id from church_by_slug('st-one'))));
    raise exception 'FAIL: volunteer wrote an assignment directly';
  exception when insufficient_privilege then null; end;
end $$;
set role authenticated;
-- "Can't make it" reopens the spot; someone else takes it; then the first person can't come back
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select cant_make_it((select a.id from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry'), 'Sick');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select join_church('st-one');
insert into volunteers (church_id, name, ministries, user_id)
  select id, 'Vol One at St One', '{pierogies}', auth.uid() from churches where slug = 'st-one';
select pg_temp.expect((select taken from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry') = 0,
  'a spot freed by "can''t make it" is open again');
select sign_up_for_event((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry'));
select pg_temp.expect((select count(*) from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry') = 0, 'the second volunteer got the spot');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  begin perform can_make_it_after_all((select a.id from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry'));
    raise exception 'FAIL: came back into a full open event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
-- someone removed from the church no longer sees its open events, even though their card stays
reset role;
update events set needed = 5 where name = 'Open fish fry';
delete from memberships where user_id = '00000000-0000-0000-0000-0000000000b1' and church_id = (select id from churches where slug = 'st-one');
update assignments set status = 'cant_make_it' where volunteer_id = (select id from volunteers where name = 'Vol One at St One');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect((select count(*) from open_events((select id from church_by_slug('st-one')))) = 0, 'a removed member sees no open events');
do $$ begin
  begin perform sign_up_for_event((select id from events where name = 'Open fish fry'));
    raise exception 'FAIL: a removed member signed up';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
reset role;
insert into memberships (church_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from churches where slug = 'st-one';
update assignments set status = 'assigned' where volunteer_id = (select id from volunteers where name = 'Vol One at St One');
update events set needed = 1 where name = 'Open fish fry';
set role authenticated;
-- the coordinator sees who signed themselves up
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((select count(*) from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry' and a.self_signup) = 2, 'coordinator sees who signed themselves up');
-- a third volunteer finds it full
reset role;
update events set needed = 1, area = null where name = 'Open fish fry';
insert into auth.users values ('00000000-0000-0000-0000-0000000000b3', 'vol3@example.org');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select join_church('st-one');
insert into volunteers (church_id, name, user_id) select id, 'Vol Three', auth.uid() from churches where slug = 'st-one';
select pg_temp.expect((select taken from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry') = 1, 'a full event shows as taken');
do $$ begin
  begin perform sign_up_for_event((select id from open_events((select id from church_by_slug('st-one'))) where name = 'Open fish fry'));
    raise exception 'FAIL: signed up for a full event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
-- Waitlist: the third volunteer joins the full event's waitlist
do $$ begin
  begin perform join_waitlist((select id from open_events((select id from church_by_slug('st-two'))) limit 1));
    raise exception 'FAIL: joined a waitlist with no event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry')) = 'waitlisted',
  'a volunteer can join the waitlist of a full event');
select pg_temp.expect((select (waiting, my_place) = (1, 1) from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry'),
  'they see they''re first in line');
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry')) = 'waitlisted'
  and (select count(*) from waitlist) = 1, 'joining twice keeps one place in line');
do $$ begin
  begin
    insert into waitlist (church_id, event_id, volunteer_id)
      select o.c, o.id, public.my_volunteer_id(o.c) from (select (select id from church_by_slug('st-one')) as c, id
        from open_events((select id from church_by_slug('st-one'))) where name = 'Open fish fry') o;
    raise exception 'FAIL: volunteer wrote a waitlist row directly';
  exception when insufficient_privilege then null; end;
end $$;
-- the volunteer who said "can't make it" joins the line too, behind them
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect((select count(*) from waitlist) = 0, 'a volunteer sees only their own place in line');
select pg_temp.expect(join_waitlist((select e.id from events e join assignments a on a.event_id = e.id where e.name = 'Open fish fry')) = 'waitlisted',
  'someone who said "can''t make it" can join the waitlist');
-- the volunteer on the roster can't make it: the first person in line gets the spot
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select cant_make_it((select a.id from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry'), 'Busy');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((select status = 'assigned' and from_waitlist_at is not null and self_signup from assignments a
  join events e on e.id = a.event_id join volunteers v on v.id = a.volunteer_id where e.name = 'Open fish fry' and v.name = 'Vol Three'),
  'when a spot opens, the next person on the waitlist is put on the roster');
select pg_temp.expect((select count(*) from waitlist w join volunteers v on v.id = w.volunteer_id where v.name = 'Vol Three') = 0, 'and leaves the waitlist');
select pg_temp.expect((select count(*) from waitlist) = 1, 'the coordinator sees who is still waiting');
select pg_temp.expect((select count(*) from followups f join assignments a on a.id = f.assignment_id join volunteers v on v.id = a.volunteer_id
  where v.name = 'Vol One at St One' and not f.done) = 0, 'no "find someone" follow-up when the waitlist filled the spot');
-- the coordinator needs one more person: the next in line moves up (their old "can't make it" is cleared)
update events set needed = 2 where name = 'Open fish fry';
select pg_temp.expect((select status = 'assigned' and from_waitlist_at is not null and cant_reason = '' from assignments a
  join events e on e.id = a.event_id where e.name = 'Open fish fry' and a.volunteer_id = (select id from volunteers where user_id = '00000000-0000-0000-0000-0000000000b2' and church_id = e.church_id)),
  'more spots are filled from the waitlist');
select pg_temp.expect((select count(*) from waitlist) = 0, 'the waitlist is empty now');
-- leaving the waitlist
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect(join_waitlist((select e.id from events e join assignments a on a.event_id = e.id where e.name = 'Open fish fry')) = 'waitlisted', 'joins again');
select leave_waitlist((select e.id from events e join assignments a on a.event_id = e.id where e.name = 'Open fish fry'));
select pg_temp.expect((select count(*) from waitlist) = 0, 'a volunteer can leave the waitlist');
select pg_temp.expect(join_waitlist((select e.id from events e join assignments a on a.event_id = e.id where e.name = 'Open fish fry')) = 'waitlisted', 'joins once more');
-- the coordinator takes someone off the roster: the spot goes to the waitlist
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
delete from assignments where id = (select a.id from assignments a join volunteers v on v.id = a.volunteer_id
  join events e on e.id = a.event_id where e.name = 'Open fish fry' and v.name = 'Vol Three');
select pg_temp.expect((select status from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol One at St One') = 'assigned', 'a spot freed by the coordinator goes to the waitlist');
-- with sign-up closed, a freed spot is left for the coordinator to fill
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry')) = 'waitlisted', 'third volunteer waits again');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
update events set open_signup = false where name = 'Open fish fry';
delete from assignments where id = (select a.id from assignments a join volunteers v on v.id = a.volunteer_id
  join events e on e.id = a.event_id where e.name = 'Open fish fry' and v.name = 'Vol One at St One');
select pg_temp.expect((select count(*) from waitlist) = 1, 'no one is moved up while sign-up is closed');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect((select my_place from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry') = 1,
  'someone waiting still sees the event after sign-up closes, so they can leave');
-- a coordinator adding someone from the waitlist to the roster takes them off it
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
insert into assignments (church_id, event_id, volunteer_id) select w.church_id, w.event_id, w.volunteer_id from waitlist w;
select pg_temp.expect((select count(*) from waitlist) = 0, 'putting someone on the roster takes them off the waitlist');
-- someone removed from the church while waiting doesn't get the spot
update events set open_signup = true where name = 'Open fish fry';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry')) = 'waitlisted', 'Vol One waits');
reset role;
delete from memberships where user_id = '00000000-0000-0000-0000-0000000000b1' and church_id = (select id from churches where slug = 'st-one');
update events set needed = 3 where name = 'Open fish fry';
select pg_temp.expect((select count(*) from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol One at St One') = 0 and (select count(*) from waitlist) = 0,
  'someone removed from the church loses their place instead of being put on the roster');
insert into memberships (church_id, user_id) select id, '00000000-0000-0000-0000-0000000000b1' from churches where slug = 'st-one';
update events set needed = 2 where name = 'Open fish fry';
set role authenticated;
-- someone who said "can't make it" still sees the event, so they can join its waitlist when it's full
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select cant_make_it((select a.id from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry'), '');
select pg_temp.expect((select count(*) from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry') = 1,
  'a volunteer who can''t make it still sees the event in their open list');
-- coordinator roster changes go through functions that lock the event first
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
set role authenticated;
do $$ begin
  begin perform set_attendance((select a.id from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry' limit 1), 'missed');
    raise exception 'FAIL: a volunteer changed attendance';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform remove_from_roster((select a.id from assignments a join events e on e.id = a.event_id where e.name = 'Open fish fry' limit 1));
    raise exception 'FAIL: a volunteer took someone off a roster';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Open fish fry')) in ('waitlisted', 'signed_up'), 'Vol One wants in');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select set_attendance((select a.id from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol Three'), 'attended');
select pg_temp.expect((select status from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol Three') = 'attended', 'a coordinator records attendance');
select remove_from_roster((select a.id from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol Three'));
select pg_temp.expect((select count(*) from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol Three') = 0
  and (select status from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.name = 'Open fish fry' and v.name = 'Vol One at St One') = 'assigned', 'a coordinator takes someone off, and the spot goes to the waitlist');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
do $$ begin
  begin perform delete_volunteer((select id from volunteers where name = 'Vol Three'));
    raise exception 'FAIL: a volunteer deleted a card';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select delete_volunteer((select id from volunteers where name = 'Vol Three'));
select pg_temp.expect((select count(*) from volunteers where name = 'Vol Three') = 0, 'a coordinator deletes a volunteer');

-- Jobs and shifts: the coordinator sets up a picnic with a raffle job in two shifts and a cleanup job
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
insert into events (church_id, name, date, place, notes)
  select id, 'Church picnic', current_date + 30, 'Parish grounds', 'Wear your parish T-shirt.' from churches where slug = 'st-one';
insert into events (church_id, parent_id, name, time, needed, sort, date, place, open_signup)
  select church_id, id, 'Raffle tickets', '12-3', 1, 1, current_date + 99, 'Somewhere else', true from events where name = 'Church picnic';
insert into events (church_id, parent_id, name, time, needed, sort, notes)
  select church_id, id, 'Raffle tickets', '3-6', 1, 2, 'Cash box is in the office.' from events where name = 'Church picnic';
insert into events (church_id, parent_id, name, time, needed, sort)
  select church_id, id, 'Cleanup', '6-9', null, 3 from events where name = 'Church picnic';
select pg_temp.expect((select bool_and(s.date = p.date and s.place = p.place and not s.open_signup) from events s join events p on p.id = s.parent_id),
  'a shift always has its big event''s date, place and sign-up');
do $$ begin
  begin
    insert into events (church_id, parent_id, name) select church_id, id, 'Sub-shift' from events where name = 'Cleanup';
    raise exception 'FAIL: a shift got shifts of its own';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    insert into events (church_id, parent_id, name)
      select (select id from churches where slug = 'st-two'), id, 'Other church shift' from events where name = 'Church picnic';
    raise exception 'FAIL: a shift was added under another church''s event';
  exception when raise_exception or insufficient_privilege or foreign_key_violation then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
update events set parent_id = null where name = 'Cleanup';
select pg_temp.expect((select parent_id is not null from events where name = 'Cleanup'), 'a shift can''t be moved out of its event');
-- opening the picnic for sign-up opens every shift
update events set open_signup = true where name = 'Church picnic';
select pg_temp.expect((select bool_and(open_signup) from events where parent_id is not null), 'opening the big event opens its shifts');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select pg_temp.expect((select count(*) from open_events((select id from churches where slug = 'st-one')) where name = 'Church picnic') = 0,
  'volunteers sign up for shifts, not the big event itself');
select pg_temp.expect((select count(*) from open_events((select id from churches where slug = 'st-one')) where parent_name = 'Church picnic') = 3,
  'volunteers see every shift, with the big event''s name');
do $$ begin
  begin perform sign_up_for_event((select id from events where name = 'Church picnic'));
    raise exception 'FAIL: signed up for a big event with shifts';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select sign_up_for_event((select id from open_events((select id from churches where slug = 'st-one')) where time = '12-3'));
select sign_up_for_event((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Cleanup'));
select pg_temp.expect((select count(*) from assignments a join events e on e.id = a.event_id where e.parent_id is not null) = 2,
  'one volunteer can take two shifts of the same event');
select pg_temp.expect((select count(*) from events where name = 'Church picnic') = 1, 'a volunteer on a shift can see the big event');
select pg_temp.expect((select count(*) from events where parent_id is not null) = 2, 'but only the shifts they''re on');
-- the 12-3 shift is full, so the next volunteer waits for it while the 3-6 shift is still open
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
-- (their card was deleted above, so they fill it in again)
insert into volunteers (church_id, name, user_id)
  select id, 'Vol Three', auth.uid() from churches where slug = 'st-one' and public.my_volunteer_id(id) is null;
select pg_temp.expect((select taken = 1 and needed = 1 from open_events((select id from churches where slug = 'st-one')) where time = '12-3'), 'each shift counts its own spots');
select pg_temp.expect((select taken = 0 from open_events((select id from churches where slug = 'st-one')) where time = '3-6'), 'another shift of the same job is still open');
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where time = '12-3')) = 'waitlisted',
  'a full shift has its own waitlist');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
select cant_make_it((select a.id from assignments a join events e on e.id = a.event_id where e.time = '12-3'), '');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select pg_temp.expect((select v.name from assignments a join volunteers v on v.id = a.volunteer_id join events e on e.id = a.event_id
  where e.time = '12-3' and a.status = 'assigned') = 'Vol Three', 'a spot freed on a shift goes to that shift''s waitlist');
-- copying the picnic to next year copies its jobs and shifts, without anyone on them
select pg_temp.expect(copy_event((select id from events where name = 'Church picnic'), current_date + 395, 'Church picnic next year') is not null, 'a coordinator copies an event');
select pg_temp.expect((select count(*) from events s join events p on p.id = s.parent_id
  where p.name = 'Church picnic next year' and s.date = current_date + 395 and not s.open_signup) = 3, 'the copy has every shift, on the new date, with sign-up closed');
select pg_temp.expect((select count(*) from assignments a join events s on s.id = a.event_id join events p on p.id = s.parent_id
  where p.name = 'Church picnic next year') = 0, 'nobody is on the copy''s shifts');
select pg_temp.expect((select string_agg(s.name || ' ' || s.time || ' ' || coalesce(s.needed::text, '-'), ', ' order by s.sort) from events s join events p on p.id = s.parent_id
  where p.name = 'Church picnic next year') = 'Raffle tickets 12-3 1, Raffle tickets 3-6 1, Cleanup 6-9 -', 'the copy keeps each shift''s job, hours and spots');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1');
do $$ begin
  begin perform copy_event((select id from events where name = 'Church picnic'), current_date + 400);
    raise exception 'FAIL: a volunteer copied an event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
do $$ begin
  begin perform copy_event((select id from events where name = 'Church picnic' limit 1), current_date + 400);
    raise exception 'FAIL: another church copied this church''s event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
-- saving a job changes, adds and removes its shifts in one go
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select save_job((select id from events where name = 'Church picnic next year'), 'Raffle tickets', 'Raffle table', 'Bring change.',
  jsonb_build_array(jsonb_build_object('id', (select s.id from events s join events p on p.id = s.parent_id where p.name = 'Church picnic next year' and s.time = '12-3'), 'time', '12-3', 'needed', 2),
                    jsonb_build_object('time', '6-9', 'needed', 1)));
select pg_temp.expect((select string_agg(s.name || ' ' || s.time || ' ' || coalesce(s.needed::text, '-'), ', ' order by s.sort, s.name) from events s join events p on p.id = s.parent_id
  where p.name = 'Church picnic next year') = 'Raffle table 12-3 2, Raffle table 6-9 1, Cleanup 6-9 -', 'saving a job renames, changes, adds and removes its shifts, keeping its place');
select save_job((select id from events where name = 'Church picnic next year'), '', 'Bingo', '', jsonb_build_array(jsonb_build_object('time', 'All day')));
select pg_temp.expect((select s.sort > (select max(x.sort) from events x where x.parent_id = s.parent_id and x.name <> 'Bingo') from events s where s.name = 'Bingo'), 'a new job goes after the others');
do $$ begin
  begin perform save_job((select id from events where name = 'Church picnic next year'), 'Bingo', 'Bingo', '',
      jsonb_build_array(jsonb_build_object('time', 'Morning'), jsonb_build_object('id', gen_random_uuid(), 'time', 'x')));
    raise exception 'FAIL: saved a job with a shift that doesn''t exist';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.expect((select count(*) from events where name = 'Bingo') = 1 and (select time from events where name = 'Bingo') = 'All day', 'a failed save changes nothing');
-- splitting an event that has a waitlist: nobody moves up onto the event itself, and the person waiting still sees it
insert into events (church_id, name, date, needed, open_signup) select id, 'Split me', current_date + 20, 1, true from churches where slug = 'st-one';
insert into assignments (church_id, event_id, volunteer_id) select e.church_id, e.id, v.id from events e join volunteers v on v.church_id = e.church_id
  where e.name = 'Split me' and v.name = 'Vol One at St One';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect(join_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Split me')) = 'waitlisted', 'someone waits for the event before it has shifts');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
select save_job((select id from events where name = 'Split me'), '', 'Setup', '', jsonb_build_array(jsonb_build_object('time', '9-10', 'needed', 2)));
delete from assignments where event_id = (select id from events where name = 'Split me');
select pg_temp.expect((select count(*) from assignments where event_id = (select id from events where name = 'Split me')) = 0,
  'once an event has shifts, nobody is moved up onto the event itself');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b3');
select pg_temp.expect((select my_place from open_events((select id from churches where slug = 'st-one')) where name = 'Split me') = 1,
  'someone still waiting for the whole event sees it, so they can leave');
select leave_waitlist((select id from open_events((select id from churches where slug = 'st-one')) where name = 'Split me'));
select pg_temp.expect((select count(*) from open_events((select id from churches where slug = 'st-one')) where name = 'Split me') = 0, 'and then only its shifts are offered');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
delete from events where name = 'Split me';
-- deleting the big event deletes its shifts and their rosters
delete from events where name in ('Church picnic', 'Church picnic next year');
select pg_temp.expect((select count(*) from events where parent_id is not null) = 0, 'deleting an event deletes its shifts');

-- tidy up so the checks below see the same data as before
reset role;
delete from followups where note like '%Open fish fry%';
delete from events where name in ('Open fish fry', 'Closed event', 'Usher open', 'Old open event', 'Church two open');
delete from volunteers where name in ('Vol One at St One', 'Vol Three');
delete from memberships where church_id = (select id from churches where slug = 'st-one')
  and user_id in ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b3');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');

-- an event that is over everywhere can't be changed
reset role;
update events set date = current_date - 2;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ begin
  begin perform cant_make_it((select id from assignments), ''); raise exception 'FAIL: changed a past event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.expect(not event_is_over(current_date), 'an event today is not over');

-- the last admin of a church cannot be removed or demoted
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin
    update memberships set role = 'volunteer' where user_id = auth.uid();
    raise exception 'FAIL: demoted the last admin';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;

-- only the platform owner changes a church's link name or pauses it; admins still edit its name
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  begin
    update churches set slug = 'st-uno' where slug = 'st-one';
    raise exception 'FAIL: a church admin changed the link name';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    update churches set active = false where slug = 'st-one';
    raise exception 'FAIL: a church admin paused their church';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
update churches set org_name = 'St. One Parish Church' where slug = 'st-one';
select pg_temp.expect((select org_name from church_by_slug('st-one')) = 'St. One Parish Church', 'a church admin can still rename their church');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a0');
update churches set org_name = 'St. One Parish', slug = 'st-uno', reminder_days = 3 where slug = 'st-one';
select pg_temp.expect((select reminder_days from churches where slug = 'st-uno') = 3, 'the platform owner edits a church''s name, link and reminders');
update churches set slug = 'st-one' where slug = 'st-uno';

-- the platform owner hands a church to a new admin who hasn't signed in yet
select pg_temp.expect(invite_to_church((select id from churches where slug = 'st-one'), 'New.Admin@example.org', 'admin') = 'invited', 'the platform owner invites a new admin');
update memberships set role = 'volunteer'
 where church_id = (select id from churches where slug = 'st-one') and user_id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.expect((select role from memberships where church_id = (select id from churches where slug = 'st-one')
  and user_id = '00000000-0000-0000-0000-0000000000a1') = 'volunteer', 'the old admin is now a volunteer');
-- ...and that waiting invitation can't then be cancelled or downgraded, leaving no admin at all
do $$ begin
  begin
    delete from invites where email = 'new.admin@example.org';
    raise exception 'FAIL: cancelled the only way the church has an admin';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin
    perform invite_to_church((select id from churches where slug = 'st-one'), 'new.admin@example.org', 'coordinator');
    raise exception 'FAIL: downgraded the only admin invitation';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
select pg_temp.expect((select role from invites where email = 'new.admin@example.org') = 'admin', 'the replacement admin invitation is kept');
reset role;
insert into auth.users values ('00000000-0000-0000-0000-0000000000a3', 'new.admin@example.org');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3');
select sync_me();
select pg_temp.expect(church_role((select id from churches where slug = 'st-one')) = 'admin', 'the new admin is admin after first sign-in');
-- without a waiting invitation, even the platform owner can't leave a church with no admin
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a0');
do $$ begin
  begin
    update memberships set role = 'volunteer'
     where church_id = (select id from churches where slug = 'st-one') and user_id = '00000000-0000-0000-0000-0000000000a3';
    raise exception 'FAIL: the platform owner left a church with no admin';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
-- put things back as they were for the checks below
update memberships set role = 'admin'
 where church_id = (select id from churches where slug = 'st-one') and user_id = '00000000-0000-0000-0000-0000000000a1';
reset role;
delete from memberships where user_id = '00000000-0000-0000-0000-0000000000a3';
delete from profiles where id = '00000000-0000-0000-0000-0000000000a3';
delete from auth.users where id = '00000000-0000-0000-0000-0000000000a3';
set role authenticated;

-- Service hours: staff set an event's hours (0.25 to 24); volunteers read them on their own events but can't change them
reset role;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
update events set hours = 2.5 where name = 'Pierogi batch';
select pg_temp.expect((select hours from events where name = 'Pierogi batch') = 2.5, 'a coordinator sets an event''s service hours');
do $$ begin
  begin update events set hours = 25 where name = 'Pierogi batch'; raise exception 'FAIL: 25 hours accepted';
  exception when check_violation then null; end;
  begin update events set hours = 0 where name = 'Pierogi batch'; raise exception 'FAIL: 0 hours accepted';
  exception when check_violation then null; end;
end $$;
update events set hours = null where name = 'Pierogi batch';
select pg_temp.expect((select hours from events where name = 'Pierogi batch') is null, 'hours can be cleared to count from the time');
update events set hours = 3 where name = 'Pierogi batch';
select copy_event((select id from events where name = 'Pierogi batch'), '2031-01-01', 'Pierogi batch copy');
select pg_temp.expect((select hours from events where name = 'Pierogi batch copy') = 3, 'copying an event keeps its service hours');
delete from events where name = 'Pierogi batch copy';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect((select hours from events where name = 'Pierogi batch') = 3, 'a volunteer sees the hours of an event they are on');
do $$ begin
  update events set hours = 10 where name = 'Pierogi batch';
  if found then raise exception 'FAIL: volunteer changed an event''s hours'; end if;
end $$;
reset role;

-- platform owner can delete a church; everything in it goes with it
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a0');
delete from churches where slug = 'st-two';
reset role;
select pg_temp.expect((select count(*) from volunteers where name = 'Vol One') = 0, 'deleting a church removes its data');
select pg_temp.expect((select count(*) from memberships m where not exists (select 1 from churches c where c.id = m.church_id)) = 0, 'no orphaned memberships');

-- nobody but the platform owner can list churches; a link reveals only its own church
reset role;
insert into churches (slug, org_name) values ('st-three', 'Church Three');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
select pg_temp.expect((select count(*) from churches) = 1, 'a volunteer sees only their own church');
select pg_temp.expect((select count(*) from church_by_slug('st-three')) = 1, 'a church link shows that church');
-- Weekly repeating events: copies of the series' latest week, one per week, sharing series_id
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1');
insert into events (church_id, name, date, time, needed, open_signup, hours)
  select id, 'Sunday lectors', '2030-01-06', '8:45 am', 2, true, 1.5 from churches where slug = 'st-one';
insert into events (church_id, name) select id, 'Undated event' from churches where slug = 'st-one';
select pg_temp.expect(repeat_weekly((select id from events where name = 'Sunday lectors'), '2030-01-29') = 3, 'repeat_weekly adds the following weeks through the date');
select pg_temp.expect((select count(*) = 4 and count(distinct series_id) = 1 and bool_and(series_id is not null)
  and string_agg(date::text, ',' order by date) = '2030-01-06,2030-01-13,2030-01-20,2030-01-27'
  and bool_and(time = '8:45 am' and needed = 2 and open_signup) from events where name = 'Sunday lectors'),
  'the weeks are one series, a week apart, with the same details');
select pg_temp.expect((select bool_and(hours = 1.5) from events where name = 'Sunday lectors'), 'every week keeps the service hours');
update events set time = '8:40 am' where name = 'Sunday lectors' and date = '2030-01-27';
select pg_temp.expect(repeat_weekly((select id from events where name = 'Sunday lectors' and date = '2030-01-13'), '2030-02-10') = 2,
  'repeating any week again adds weeks after the last one');
select pg_temp.expect((select string_agg(time, ',' order by date) from events where name = 'Sunday lectors' and date > '2030-01-27') = '8:40 am,8:40 am',
  'new weeks copy the latest week');
select pg_temp.expect(repeat_weekly((select id from events where name = 'Sunday lectors' and date = '2030-01-06'), '2030-01-01') = 0, 'a date before the next week adds nothing');
do $$ begin
  begin perform repeat_weekly((select id from events where name = 'Sunday lectors' limit 1), '2032-01-01');
    raise exception 'FAIL: repeated for more than a year';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform repeat_weekly((select id from events where name = 'Undated event'), '2030-03-01');
    raise exception 'FAIL: repeated an event with no date';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
-- a weekly event with jobs and shifts: every new week gets the same shifts, nobody on them
insert into events (church_id, name, date, open_signup)
  select id, 'Weekly fish fry', '2030-03-01', true from churches where slug = 'st-one';
select save_job((select id from events where name = 'Weekly fish fry'), '', 'Kitchen', '', '[{"time": "4-6", "needed": 2}, {"time": "6-8", "needed": 3}]'::jsonb);
insert into assignments (church_id, event_id, volunteer_id)
  select e.church_id, e.id, v.id from events e, volunteers v where e.name = 'Kitchen' and e.time = '4-6' and v.name = 'Card Person';
select pg_temp.expect(repeat_weekly((select id from events where name = 'Weekly fish fry'), '2030-03-15') = 2, 'a weekly event with shifts repeats');
select pg_temp.expect((select count(*) from events s join events p on p.id = s.parent_id
   where p.name = 'Weekly fish fry' and p.date > '2030-03-01') = 4
  and (select bool_and(s.date = p.date and s.open_signup and s.series_id is null) from events s join events p on p.id = s.parent_id where p.name = 'Weekly fish fry')
  and (select bool_and(open_signup and series_id is not null) from events where name = 'Weekly fish fry'),
  'each new week gets the same jobs and shifts on its own date, open for sign-up like the first');
select pg_temp.expect((select count(*) from assignments a join events s on s.id = a.event_id where s.name = 'Kitchen') = 1,
  'nobody is put on the new weeks'' shifts');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
do $$ begin
  begin perform repeat_weekly((select id from events where name = 'Sunday lectors' limit 1), '2030-03-01');
    raise exception 'FAIL: another church repeated the event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
reset role;
select pg_temp.expect((select count(*) from events where name = 'Sunday lectors') = 6, 'another church cannot add weeks');
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b2');
do $$ declare ev uuid; begin
  reset role; ev := (select id from events where name = 'Sunday lectors' limit 1); set role authenticated;
  begin perform repeat_weekly(ev, '2030-03-01');
    raise exception 'FAIL: a volunteer repeated an event';
  exception when raise_exception then if sqlerrm like 'FAIL%' then raise; end if; end;
end $$;
reset role;
select pg_temp.expect((select count(*) from events where name = 'Sunday lectors') = 6, 'volunteers cannot add weeks');
set role authenticated;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a0');
select pg_temp.expect((select count(*) from churches) = 2, 'the platform owner sees every church');
select pg_temp.as_user('');
set role anon;
do $$ begin
  begin
    perform count(*) from churches;
    raise exception 'FAIL: visitors could list churches';
  exception when insufficient_privilege then null; end;
end $$;
select pg_temp.expect((select org_name from church_by_slug('st-three')) = 'Church Three', 'a visitor with the link sees that church''s name');
select pg_temp.expect((select count(*) from church_by_slug('st-')) = 0, 'a partial link name finds nothing');
reset role;

select 'ALL RLS CHECKS PASSED' as result;
