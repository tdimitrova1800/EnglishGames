-- Stage 1 "Foundation": materials with permanent question numbers, groups, lessons, assignments.
-- As everywhere: clients never write to the tables, only through the functions below.
-- The teacher panel screens for these come in Stage 2; Hero Flight still reads its content.json until Stage 3.

-- ---------------------------------------------------------------- materials
-- A material is one unit of teaching content (e.g. "Unit 3 – My future job").
-- sections: the parts of the material in order, e.g. the 10 levels of Unit 3: [{key, topic, unit, intro, intro_tr}]
create table public.materials (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(title) between 1 and 120),
  status       text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  sections     jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array'),
  next_item_no int  not null default 1 check (next_item_no >= 1),   -- the next question number; never goes down
  version      int  not null default 1,
  source       text unique check (char_length(source) <= 200),   -- where it was imported from, e.g. 'games/hero-flight/content.json'
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- One question / task of a material. item_no is its PERMANENT number inside the material:
-- it is given once, never changes when the question is edited or moved, and is never reused,
-- even after the question is deleted (deleted_at). Results and statistics point to it.
create table public.material_items (
  material_id uuid not null references public.materials (id) on delete cascade,
  item_no     int  not null check (item_no >= 1),
  section     text check (char_length(section) <= 40),
  position    int  not null default 0,
  data        jsonb not null check (jsonb_typeof(data) = 'object'),   -- {t, q, opts, a, ex, ...} as in content.json
  legacy_qid  text check (char_length(legacy_qid) <= 20),             -- the old number, e.g. 'L1-3' (Hero Flight results)
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  primary key (material_id, item_no)
);
create index material_items_order on public.material_items (material_id, section, position);
create unique index material_items_legacy on public.material_items (material_id, legacy_qid) where legacy_qid is not null;

-- ---------------------------------------------------------------- groups
create table public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  archived    boolean not null default false,
  created_at  timestamptz not null default now()
);
create unique index groups_name_lower on public.groups (lower(name)) where not archived;

create table public.group_members (
  group_id    uuid not null references public.groups (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (group_id, student_id)
);

-- ---------------------------------------------------------------- lessons
-- A lesson is with one student OR with one group. notes are for the teacher only.
create table public.lessons (
  id           uuid primary key default gen_random_uuid(),
  starts_at    timestamptz not null,
  duration_min int  not null default 60 check (duration_min between 10 and 300),
  student_id   uuid references public.profiles (id) on delete cascade,
  group_id     uuid references public.groups (id) on delete cascade,
  topic        text check (char_length(topic) <= 200),
  notes        text check (char_length(notes) <= 4000),
  created_at   timestamptz not null default now(),
  check ((student_id is null) <> (group_id is null))
);
create index lessons_when on public.lessons (starts_at);

create table public.lesson_materials (
  lesson_id   uuid not null references public.lessons (id) on delete cascade,
  material_id uuid not null references public.materials (id) on delete cascade,
  primary key (lesson_id, material_id)
);

-- ---------------------------------------------------------------- assignments
-- "Do this material": to one student OR to one group, optionally in a given game (null = the child chooses), with a due date.
create table public.assignments (
  id          uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials (id) on delete cascade,
  student_id  uuid references public.profiles (id) on delete cascade,
  group_id    uuid references public.groups (id) on delete cascade,
  game_id     text references public.games (id) on delete set null,
  due_at      timestamptz,
  note        text check (char_length(note) <= 500),
  created_at  timestamptz not null default now(),
  check ((student_id is null) <> (group_id is null))
);

-- ---------------------------------------------------------------- lock down
alter table public.materials        enable row level security;
alter table public.material_items   enable row level security;
alter table public.groups           enable row level security;
alter table public.group_members    enable row level security;
alter table public.lessons          enable row level security;
alter table public.lesson_materials enable row level security;
alter table public.assignments      enable row level security;
revoke all on public.materials, public.material_items, public.groups, public.group_members,
  public.lessons, public.lesson_materials, public.assignments from anon, authenticated;

create or replace function public.teacher_only() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_teacher() then raise exception 'teachers only' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- materials: teacher
create or replace function public.teacher_materials() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.teacher_only();
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'status', m.status, 'version', m.version, 'source', m.source,
            'items', (select count(*) from public.material_items i where i.material_id = m.id and i.deleted_at is null),
            'updated_at', m.updated_at) order by m.updated_at desc)
            from public.materials m), '[]'::jsonb);
end $$;

-- The whole material: sections and every question with its permanent number (deleted ones are left out).
create or replace function public.teacher_material(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.materials;
begin
  perform public.teacher_only();
  select * into m from public.materials where id = p_id;
  if m.id is null then raise exception 'unknown material'; end if;
  return jsonb_build_object('id', m.id, 'title', m.title, 'status', m.status, 'version', m.version, 'sections', m.sections,
    'items', coalesce((select jsonb_agg(jsonb_build_object('no', i.item_no, 'section', i.section, 'position', i.position,
                         'legacy_qid', i.legacy_qid, 'data', i.data) order by i.section, i.position, i.item_no)
                         from public.material_items i where i.material_id = m.id and i.deleted_at is null), '[]'::jsonb));
end $$;

create or replace function public.teacher_save_material(p_id uuid, p_title text, p_status text, p_sections jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  perform public.teacher_only();
  if p_title is null or char_length(trim(p_title)) not between 1 and 120 then raise exception 'bad title'; end if;
  if p_status not in ('draft', 'published', 'archived') then raise exception 'bad status'; end if;
  if jsonb_typeof(coalesce(p_sections, '[]'::jsonb)) <> 'array' then raise exception 'bad sections'; end if;
  if p_id is null then
    insert into public.materials (title, status, sections) values (trim(p_title), p_status, coalesce(p_sections, '[]'::jsonb)) returning id into mid;
  else
    update public.materials set title = trim(p_title), status = p_status, sections = coalesce(p_sections, '[]'::jsonb),
           version = version + 1, updated_at = now()
     where id = p_id returning id into mid;
    if mid is null then raise exception 'unknown material'; end if;
  end if;
  return mid;
end $$;

-- Adds a question (p_item_no null: it gets the next permanent number) or changes one (the number stays).
create or replace function public.teacher_save_item(p_material uuid, p_item_no int, p_section text, p_position int, p_data jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.teacher_only();
  if jsonb_typeof(p_data) <> 'object' or p_data->>'t' is null or octet_length(p_data::text) > 20000 then raise exception 'bad item'; end if;
  if p_item_no is null then
    update public.materials set next_item_no = next_item_no + 1, version = version + 1, updated_at = now()
     where id = p_material returning next_item_no - 1 into n;
    if n is null then raise exception 'unknown material'; end if;
    insert into public.material_items (material_id, item_no, section, position, data) values (p_material, n, p_section, coalesce(p_position, 0), p_data);
  else
    update public.material_items set section = p_section, position = coalesce(p_position, position), data = p_data, updated_at = now()
     where material_id = p_material and item_no = p_item_no and deleted_at is null returning item_no into n;
    if n is null then raise exception 'unknown item'; end if;
    update public.materials set version = version + 1, updated_at = now() where id = p_material;
  end if;
  return n;
end $$;

-- Imports a whole material from a file (a game's content.json, later any file) in one call.
-- p_doc: {title, status, sections: [...], items: [{section, position, legacy_qid, data}, ...]}
-- The questions get the permanent numbers 1, 2, 3 … in file order. Importing the same source again changes nothing.
create or replace function public.teacher_import_material(p_source text, p_doc jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare mid uuid; it jsonb; n int := 0;
begin
  perform public.teacher_only();
  if p_source is null or char_length(p_source) not between 1 and 200 then raise exception 'bad source'; end if;
  select id into mid from public.materials where source = p_source;
  if mid is not null then return mid; end if;
  if jsonb_typeof(p_doc) <> 'object' or jsonb_typeof(p_doc->'items') <> 'array' or jsonb_array_length(p_doc->'items') > 1000
     or octet_length(p_doc::text) > 1000000 then raise exception 'bad material file'; end if;
  insert into public.materials (title, status, sections, source, next_item_no)
  values (left(coalesce(nullif(trim(p_doc->>'title'), ''), p_source), 120), coalesce(nullif(p_doc->>'status', ''), 'draft'),
          coalesce(p_doc->'sections', '[]'::jsonb), p_source, jsonb_array_length(p_doc->'items') + 1)
  returning id into mid;
  for it in select * from jsonb_array_elements(p_doc->'items') loop
    n := n + 1;
    if jsonb_typeof(it->'data') <> 'object' or it->'data'->>'t' is null then raise exception 'bad item %', n; end if;
    insert into public.material_items (material_id, item_no, section, position, legacy_qid, data)
    values (mid, n, left(it->>'section', 40), coalesce((it->>'position')::int, n), left(it->>'legacy_qid', 20), it->'data');
  end loop;
  return mid;
end $$;

-- Deleting keeps the row (marked deleted), so the number is never given to another question.
create or replace function public.teacher_delete_item(p_material uuid, p_item_no int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.teacher_only();
  update public.material_items set deleted_at = now() where material_id = p_material and item_no = p_item_no and deleted_at is null;
  update public.materials set version = version + 1, updated_at = now() where id = p_material;
end $$;

-- ---------------------------------------------------------------- groups: teacher
create or replace function public.teacher_groups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.teacher_only();
  return coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'archived', g.archived,
            'students', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nick', p.nick) order by p.nick)
                                    from public.group_members gm join public.profiles p on p.id = gm.student_id
                                   where gm.group_id = g.id), '[]'::jsonb)) order by g.archived, g.name)
            from public.groups g), '[]'::jsonb);
end $$;

-- Creates (p_id null) or renames a group and sets exactly who is in it.
create or replace function public.teacher_save_group(p_id uuid, p_name text, p_students uuid[], p_archived boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare gid uuid;
begin
  perform public.teacher_only();
  if p_name is null or char_length(trim(p_name)) not between 1 and 60 then raise exception 'bad name'; end if;
  if exists (select 1 from unnest(coalesce(p_students, '{}')) s
             where not exists (select 1 from public.profiles p where p.id = s and p.role = 'student')) then raise exception 'unknown student'; end if;
  if p_id is null then
    insert into public.groups (name, archived) values (trim(p_name), coalesce(p_archived, false)) returning id into gid;
  else
    update public.groups set name = trim(p_name), archived = coalesce(p_archived, false) where id = p_id returning id into gid;
    if gid is null then raise exception 'unknown group'; end if;
  end if;
  delete from public.group_members where group_id = gid and student_id <> all (coalesce(p_students, '{}'));
  insert into public.group_members (group_id, student_id) select gid, s from unnest(coalesce(p_students, '{}')) s on conflict do nothing;
  return gid;
end $$;

create or replace function public.teacher_delete_group(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin perform public.teacher_only(); delete from public.groups where id = p_id; end $$;

-- ---------------------------------------------------------------- lessons: teacher
create or replace function public.teacher_lessons(p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.teacher_only();
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'starts_at', l.starts_at, 'duration_min', l.duration_min,
            'student_id', l.student_id, 'student', (select nick from public.profiles where id = l.student_id),
            'group_id', l.group_id, 'group', (select name from public.groups where id = l.group_id),
            'topic', l.topic, 'notes', l.notes,
            'materials', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title))
                                     from public.lesson_materials lm join public.materials m on m.id = lm.material_id
                                    where lm.lesson_id = l.id), '[]'::jsonb)) order by l.starts_at)
            from public.lessons l
           where l.starts_at >= coalesce(p_from, '-infinity') and l.starts_at < coalesce(p_to, 'infinity')), '[]'::jsonb);
end $$;

create or replace function public.teacher_save_lesson(p_id uuid, p_starts_at timestamptz, p_duration_min int,
  p_student uuid, p_group uuid, p_topic text, p_notes text, p_materials uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare lid uuid;
begin
  perform public.teacher_only();
  if p_starts_at is null then raise exception 'bad time'; end if;
  if (p_student is null) = (p_group is null) then raise exception 'a lesson is with one student or one group'; end if;
  if p_student is not null and not exists (select 1 from public.profiles where id = p_student and role = 'student') then raise exception 'unknown student'; end if;
  if p_group is not null and not exists (select 1 from public.groups where id = p_group) then raise exception 'unknown group'; end if;
  if p_id is null then
    insert into public.lessons (starts_at, duration_min, student_id, group_id, topic, notes)
    values (p_starts_at, coalesce(p_duration_min, 60), p_student, p_group, p_topic, p_notes) returning id into lid;
  else
    update public.lessons set starts_at = p_starts_at, duration_min = coalesce(p_duration_min, 60), student_id = p_student,
           group_id = p_group, topic = p_topic, notes = p_notes where id = p_id returning id into lid;
    if lid is null then raise exception 'unknown lesson'; end if;
  end if;
  delete from public.lesson_materials where lesson_id = lid;
  insert into public.lesson_materials (lesson_id, material_id)
    select lid, m from unnest(coalesce(p_materials, '{}')) m where exists (select 1 from public.materials where id = m) on conflict do nothing;
  return lid;
end $$;

create or replace function public.teacher_delete_lesson(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin perform public.teacher_only(); delete from public.lessons where id = p_id; end $$;

-- ---------------------------------------------------------------- assignments: teacher
create or replace function public.teacher_assignments() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.teacher_only();
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'material_id', a.material_id,
            'material', (select title from public.materials where id = a.material_id),
            'student_id', a.student_id, 'student', (select nick from public.profiles where id = a.student_id),
            'group_id', a.group_id, 'group', (select name from public.groups where id = a.group_id),
            'game_id', a.game_id, 'due_at', a.due_at, 'note', a.note, 'created_at', a.created_at) order by a.created_at desc)
            from public.assignments a), '[]'::jsonb);
end $$;

create or replace function public.teacher_assign(p_material uuid, p_student uuid, p_group uuid, p_game text, p_due_at timestamptz, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare aid uuid;
begin
  perform public.teacher_only();
  if not exists (select 1 from public.materials where id = p_material) then raise exception 'unknown material'; end if;
  if (p_student is null) = (p_group is null) then raise exception 'assign to one student or one group'; end if;
  if p_student is not null and not exists (select 1 from public.profiles where id = p_student and role = 'student') then raise exception 'unknown student'; end if;
  if p_group is not null and not exists (select 1 from public.groups where id = p_group) then raise exception 'unknown group'; end if;
  if p_game is not null and not exists (select 1 from public.games where id = p_game) then raise exception 'unknown game'; end if;
  insert into public.assignments (material_id, student_id, group_id, game_id, due_at, note)
  values (p_material, p_student, p_group, p_game, p_due_at, p_note) returning id into aid;
  return aid;
end $$;

create or replace function public.teacher_unassign(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin perform public.teacher_only(); delete from public.assignments where id = p_id; end $$;

-- ---------------------------------------------------------------- student
-- What the child sees: only what was assigned to them (directly or through a group, published materials only)
-- and when the next lesson is. Never the teacher's lesson notes, never other children.
create or replace function public.my_plan() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_player() then raise exception 'not a player' using errcode = '42501'; end if;
  return jsonb_build_object(
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'material_id', m.id, 'material', m.title,
                     'game_id', a.game_id, 'due_at', a.due_at, 'note', a.note) order by a.due_at nulls last, a.created_at)
                     from public.assignments a join public.materials m on m.id = a.material_id and m.status = 'published'
                    where a.student_id = auth.uid()
                       or a.group_id in (select gm.group_id from public.group_members gm join public.groups g on g.id = gm.group_id
                                          where gm.student_id = auth.uid() and not g.archived)), '[]'::jsonb),
    'next_lesson', (select jsonb_build_object('starts_at', l.starts_at, 'duration_min', l.duration_min, 'topic', l.topic)
                      from public.lessons l
                     where l.starts_at + make_interval(mins => l.duration_min) > now()
                       and (l.student_id = auth.uid()
                            or l.group_id in (select group_id from public.group_members where student_id = auth.uid()))
                     order by l.starts_at limit 1));
end $$;

-- ---------------------------------------------------------------- data retention
-- Children whose data should be deleted: no play, lesson or task for 12 months (decision: delete after 12 months).
-- Only lists them; the teacher deletes them herself (deleting is never automatic).
create or replace function public.teacher_inactive_students(p_months int default 12) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.teacher_only();
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'nick', s.nick, 'last_active', s.last_active) order by s.last_active)
    from (select p.id, p.nick, greatest(p.created_at,
                 (select max(created_at) from public.level_runs where player_id = p.id),
                 (select max(starts_at) from public.lessons where student_id = p.id),
                 (select max(l.starts_at) from public.lessons l join public.group_members gm on gm.group_id = l.group_id where gm.student_id = p.id),
                 (select max(created_at) from public.assignments where student_id = p.id)) last_active
            from public.profiles p where p.role = 'student') s
   where s.last_active < now() - make_interval(months => greatest(coalesce(p_months, 12), 1))), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- rights
revoke execute on function public.teacher_only(), public.teacher_materials(), public.teacher_material(uuid),
  public.teacher_save_material(uuid, text, text, jsonb), public.teacher_save_item(uuid, int, text, int, jsonb),
  public.teacher_delete_item(uuid, int), public.teacher_groups(), public.teacher_save_group(uuid, text, uuid[], boolean),
  public.teacher_delete_group(uuid), public.teacher_lessons(timestamptz, timestamptz),
  public.teacher_save_lesson(uuid, timestamptz, int, uuid, uuid, text, text, uuid[]), public.teacher_delete_lesson(uuid),
  public.teacher_assignments(), public.teacher_assign(uuid, uuid, uuid, text, timestamptz, text), public.teacher_unassign(uuid),
  public.my_plan(), public.teacher_inactive_students(int), public.teacher_import_material(text, jsonb) from public, anon;
grant execute on function public.teacher_materials(), public.teacher_material(uuid),
  public.teacher_save_material(uuid, text, text, jsonb), public.teacher_save_item(uuid, int, text, int, jsonb),
  public.teacher_delete_item(uuid, int), public.teacher_groups(), public.teacher_save_group(uuid, text, uuid[], boolean),
  public.teacher_delete_group(uuid), public.teacher_lessons(timestamptz, timestamptz),
  public.teacher_save_lesson(uuid, timestamptz, int, uuid, uuid, text, text, uuid[]), public.teacher_delete_lesson(uuid),
  public.teacher_assignments(), public.teacher_assign(uuid, uuid, uuid, text, timestamptz, text), public.teacher_unassign(uuid),
  public.my_plan(), public.teacher_inactive_students(int), public.teacher_import_material(text, jsonb) to authenticated;
