-- Stage 1 "Foundation" tests: materials with permanent numbers, groups, lessons, assignments, what a child may see.
-- Runs inside one transaction and rolls back. The last line prints ALL DB TESTS PASSED.
begin;

insert into auth.users (id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 't@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'authenticated', 'authenticated', 's1@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'authenticated', 'authenticated', 's2@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'authenticated', 'authenticated', 's3@test.local');
insert into public.profiles (id, nick, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'Teacher', 'teacher'),
  ('00000000-0000-0000-0000-0000000000b1', 'Alex', 'student'),
  ('00000000-0000-0000-0000-0000000000b2', 'Bobby', 'student'),
  ('00000000-0000-0000-0000-0000000000b3', 'Cleo', 'student');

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
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;

set local role authenticated;

-- ---------- importing a material from a file (Unit 3 is imported this way by the teacher panel)
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
insert into ids values ('unit3', public.teacher_import_material('games/hero-flight/content.json',
  '{"title":"Unit 3 – My future job","status":"published","sections":[{"key":"L1"}],"items":[
    {"section":"L1","position":1,"legacy_qid":"L1-1","data":{"t":"mc","q":"a"}},
    {"section":"L1","position":2,"legacy_qid":"L1-2","data":{"t":"mc","q":"b"}},
    {"section":"L1","position":3,"legacy_qid":"L1-3","data":{"t":"tf","q":"c"}}]}'));
select pg_temp.check(public.teacher_import_material('games/hero-flight/content.json', '{"items":[]}') = (select v from ids where k = 'unit3'), 'importing the same file again changes nothing');
select pg_temp.check((select (e->>'items')::int from jsonb_array_elements(public.teacher_materials()) e where e->>'source' = 'games/hero-flight/content.json') = 3, 'imported material has its questions');
select pg_temp.check(exists (select 1 from jsonb_array_elements(public.teacher_material((select v from ids where k = 'unit3'))->'items') i
  where (i->>'no')::int = 3 and i->>'legacy_qid' = 'L1-3'), 'question 3 keeps its old number L1-3');
select pg_temp.check(public.teacher_save_item((select v from ids where k = 'unit3'), null, 'L1', 4, '{"t":"mc","q":"new"}') = 4, 'a new question after the import gets the next number');
select pg_temp.fails($$select public.teacher_import_material('x', '{"items":[{"data":"no"}]}')$$, 'a broken file is refused');

-- ---------- permanent question numbers
insert into ids values ('m', public.teacher_save_material(null, 'Test material', 'draft', '[]'));
select pg_temp.check(public.teacher_save_item((select v from ids where k = 'm'), null, 'A', 1, '{"t":"mc","q":"one"}') = 1, 'first question gets number 1');
select pg_temp.check(public.teacher_save_item((select v from ids where k = 'm'), null, 'A', 2, '{"t":"mc","q":"two"}') = 2, 'second question gets number 2');
select public.teacher_save_item((select v from ids where k = 'm'), 1, 'B', 9, '{"t":"mc","q":"one, edited and moved"}');
select pg_temp.check((select i->'data'->>'q' from jsonb_array_elements(public.teacher_material((select v from ids where k = 'm'))->'items') i where (i->>'no')::int = 1) = 'one, edited and moved', 'editing and moving keeps number 1');
select public.teacher_delete_item((select v from ids where k = 'm'), 2);
select pg_temp.check(public.teacher_save_item((select v from ids where k = 'm'), null, 'A', 3, '{"t":"mc","q":"three"}') = 3, 'a deleted number (2) is never reused');
select pg_temp.check(jsonb_array_length(public.teacher_material((select v from ids where k = 'm'))->'items') = 2, 'deleted question is hidden');
select pg_temp.fails($$select public.teacher_save_item((select v from ids where k = 'm'), 2, 'A', 1, '{"t":"mc"}')$$, 'editing a deleted question');
select pg_temp.fails($$select public.teacher_save_item((select v from ids where k = 'm'), null, 'A', 1, '"not an object"')$$, 'question must be an object');

-- ---------- groups, lessons, assignments
insert into ids values ('g', public.teacher_save_group(null, 'Saturday club', array['00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b2']::uuid[]));
select pg_temp.check(jsonb_array_length(public.teacher_groups()->0->'students') = 2, 'group has two students');
select pg_temp.fails($$select public.teacher_save_group(null, 'Bad', array['00000000-0000-0000-0000-0000000000a1']::uuid[])$$, 'a teacher cannot be a group member');
select pg_temp.fails($$select public.teacher_save_group(null, 'saturday CLUB', '{}')$$, 'two active groups with the same name');

select public.teacher_save_lesson(null, now() + interval '2 days', 60, null, (select v from ids where k = 'g'), 'Jobs', 'Alex is shy – praise him', array[(select v from ids where k = 'unit3')]);
select public.teacher_save_lesson(null, now() + interval '5 days', 45, '00000000-0000-0000-0000-0000000000b3', null, 'Cleo 1:1', 'private note', '{}');
select pg_temp.fails($$select public.teacher_save_lesson(null, now(), 60, '00000000-0000-0000-0000-0000000000b1', (select v from ids where k = 'g'), null, null, '{}')$$, 'a lesson with a student AND a group');
select pg_temp.check(jsonb_array_length(public.teacher_lessons(now(), now() + interval '7 days')) = 2, 'teacher sees both lessons');

select public.teacher_assign((select v from ids where k = 'unit3'), null, (select v from ids where k = 'g'), 'heroflight', now() + interval '3 days', 'Levels 1-3');
select public.teacher_assign((select v from ids where k = 'm'), '00000000-0000-0000-0000-0000000000b1', null, null, null, 'draft – not visible yet');
select pg_temp.fails($$select public.teacher_assign((select v from ids where k = 'm'), null, null, null, null, null)$$, 'an assignment needs a student or a group');

-- ---------- what a child sees
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(jsonb_array_length(public.my_plan()->'assignments') = 1, 'Alex sees the group task, not the draft material');
select pg_temp.check(public.my_plan()->'assignments'->0->>'note' = 'Levels 1-3', 'Alex sees the task note');
select pg_temp.check(public.my_plan()->'next_lesson'->>'topic' = 'Jobs', 'Alex sees his next lesson');
select pg_temp.check(public.my_plan()::text not like '%shy%', 'Alex never sees the teacher''s lesson notes');
select pg_temp.fails($$select public.teacher_groups()$$, 'student cannot list groups');
select pg_temp.fails($$select public.teacher_material((select v from ids where k = 'unit3'))$$, 'student cannot read a material with the answers');
select pg_temp.fails($$select public.teacher_assign((select v from ids where k = 'm'), '00000000-0000-0000-0000-0000000000b1', null, null, null, null)$$, 'student cannot assign');
select pg_temp.fails($$select public.teacher_import_material('hack', '{"items":[]}')$$, 'student cannot import a material');
select pg_temp.fails($$select * from public.lessons$$, 'student cannot read lessons directly');
select pg_temp.fails($$select * from public.materials$$, 'student cannot read materials directly');
select pg_temp.fails($$insert into public.group_members values ((select v from ids where k = 'g'), '00000000-0000-0000-0000-0000000000b3', now())$$, 'student cannot add himself to a group');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b3');
select pg_temp.check(jsonb_array_length(public.my_plan()->'assignments') = 0, 'Cleo (not in the group) sees no tasks');
select pg_temp.check(public.my_plan()->'next_lesson'->>'topic' = 'Cleo 1:1', 'Cleo sees only her own lesson');

-- ---------- a student who leaves the group loses its tasks and lessons
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select public.teacher_save_group((select v from ids where k = 'g'), 'Saturday club', array['00000000-0000-0000-0000-0000000000b2']::uuid[]);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.check(jsonb_array_length(public.my_plan()->'assignments') = 0, 'Alex left the group: no group tasks');
select pg_temp.check(public.my_plan()->'next_lesson' = 'null'::jsonb, 'Alex left the group: no group lesson');

-- ---------- 12 months without activity
reset role;
update public.profiles set created_at = now() - interval '2 years' where nick = 'Bobby';
delete from public.group_members where student_id = '00000000-0000-0000-0000-0000000000b2';
set local role authenticated;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check((select array_agg(e->>'nick') from jsonb_array_elements(public.teacher_inactive_students()) e) = array['Bobby'], 'only Bobby is inactive for 12 months');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select pg_temp.fails($$select public.teacher_inactive_students()$$, 'student cannot list inactive students');

-- ---------- anonymous visitor
reset role;
set local role anon;
select pg_temp.fails($$select public.my_plan()$$, 'anonymous cannot call my_plan');
select pg_temp.fails($$select public.teacher_materials()$$, 'anonymous cannot list materials');

reset role;
select 'ALL DB TESTS PASSED' as result;
rollback;
