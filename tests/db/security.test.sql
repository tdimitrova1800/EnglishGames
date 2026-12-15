-- Database security and game-rule tests.
-- Runs inside one transaction and rolls back, so it leaves no data behind.
-- Every check raises an exception when it fails; the last line prints ALL DB TESTS PASSED.
begin;

-- three fake users: a teacher and two students
insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 't@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'authenticated', 'authenticated', 's1@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'authenticated', 'authenticated', 's2@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'authenticated', 'authenticated', 'stranger@test.local');
insert into public.profiles (id, nick, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'Teacher', 'teacher'),
  ('00000000-0000-0000-0000-0000000000b1', 'Alex', 'student'),
  ('00000000-0000-0000-0000-0000000000b2', 'Bobby', 'student');
-- c1 signed up on their own: has a login but no profile

create or replace function pg_temp.act_as(uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', what; end if; end $$;
create or replace function pg_temp.fails(stmt text, what text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then return; end;
  raise exception 'TEST FAILED (should have been refused): %', what;
end $$;

set local role authenticated;

-- ---------- student 1 plays
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check((public.get_state('heroflight')->>'xp')::int = 0, 'new wallet starts at 0 XP');
select pg_temp.check((public.finish_level('heroflight', 1, 9, 10, 4, 5, false, 120, 60,
  '[{"q":"L1-2","ok":true},{"q":"L1-3","ok":false}]'::jsonb, 90)->>'stars')::int = 3, 'server gives 3 stars for 90%');
select pg_temp.check((select count(*) from public.answers) = 2, 'answers recorded');
select pg_temp.check((public.get_state('heroflight')->>'xp')::int = 120 + 60 + 30, 'XP = run XP + star bonus + win bonus');

-- cheating attempts
select pg_temp.fails($$select public.finish_level('heroflight', 2, 5, 10, 3, 5, false, 999999, 0, '[]', 60)$$, 'second run within 20 s');
select pg_temp.fails($$update public.level_runs set created_at = now() - interval '1 minute'$$, 'changing own runs directly');
select pg_temp.fails($$select public.finish_level('heroflight', 2, 11, 10, 3, 5, false, 10, 0, '[]', 60)$$, 'correct > total');
select pg_temp.fails($$select public.finish_level('heroflight', 99, 5, 10, 3, 5, false, 10, 0, '[]', 60)$$, 'level that does not exist');
select pg_temp.fails($$select public.finish_level('heroflight', 2, 5, 10, 6, 5, false, 10, 0, '[]', 60)$$, 'more goals than shots');
select pg_temp.fails($$select public.finish_level('heroflight', 2, 5, 10, 3, 5, false, -1, 0, '[]', 60)$$, 'negative XP');
select pg_temp.fails($$update public.wallets set coins = 99999$$, 'writing coins directly');
select pg_temp.fails($$insert into public.wallets (player_id, game_id, coins) values ('00000000-0000-0000-0000-0000000000b1', 'heroflight', 5)$$, 'inserting a wallet directly');
select pg_temp.fails($$update public.profiles set role = 'teacher'$$, 'student making himself a teacher');
select pg_temp.fails($$select public.teacher_overview('heroflight')$$, 'student opening the teacher view');
select pg_temp.fails($$select public.ensure_wallet('heroflight')$$, 'internal function is not callable');

-- shop
select pg_temp.fails($$select public.buy_item('heroflight', 'ball_fire')$$, 'buying without enough coins');
select pg_temp.check(public.buy_item('heroflight', 'trail_fire')->'owned' ? 'trail_fire', 'buying an affordable item');
select pg_temp.fails($$select public.buy_item('heroflight', 'trail_fire')$$, 'buying the same item twice');
select pg_temp.fails($$select public.set_prefs('heroflight', '{"hero":"hero_ninja"}', 1)$$, 'equipping an item not owned');
select pg_temp.check(public.set_prefs('heroflight', '{"trail":"trail_fire"}', 2)->>'speed' = '2', 'saving speed and equipped item');

-- ---------- XP cap: a faked huge XP value is capped by the server
reset role;
update public.level_runs set created_at = now() - interval '1 minute';
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check((public.finish_level('heroflight', 2, 2, 10, 0, 5, false, 999999, 999999, '[]', 60)->>'xp_gained')::int = 60, 'XP capped at 30 per correct answer');

-- ---------- student 2 cannot see student 1
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b2');
select pg_temp.check((select count(*) from public.wallets) = 0, 'student 2 sees no other wallets');
select pg_temp.check((select count(*) from public.level_runs) = 0, 'student 2 sees no other runs');
select pg_temp.check((select count(*) from public.answers) = 0, 'student 2 sees no other answers');
select pg_temp.check((select count(*) from public.profiles) = 1, 'student 2 sees only own profile');
select pg_temp.check((select count(*) from public.leaderboard('heroflight')) >= 1, 'leaderboard shows nick and XP');

-- ---------- self-registered stranger gets nothing
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select pg_temp.fails($$select public.get_state('heroflight')$$, 'stranger without profile cannot play');
select pg_temp.fails($$select public.leaderboard('heroflight')$$, 'stranger cannot read leaderboard');
select pg_temp.check((select count(*) from public.profiles) = 0, 'stranger sees no profiles');
select pg_temp.check((select count(*) from public.shop_items) = 0, 'stranger sees no shop');

-- ---------- anonymous visitor (no login)
reset role;
set local role anon;
select pg_temp.fails($$select * from public.profiles$$, 'anonymous cannot read profiles');
select pg_temp.fails($$select public.get_state('heroflight')$$, 'anonymous cannot call game functions');
select pg_temp.check(public.ping() >= 1, 'keep-alive ping works without login');

-- ---------- teacher sees everything
reset role;
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check(jsonb_array_length(public.teacher_overview('heroflight')) = 2, 'teacher sees both students');
select pg_temp.check((select count(*) from public.answers) = 2, 'teacher reads answers');
select pg_temp.check(not exists (select 1 from public.leaderboard('heroflight') where nick = 'Teacher'), 'teacher not on leaderboard');

reset role;
select 'ALL DB TESTS PASSED' as result;
rollback;
