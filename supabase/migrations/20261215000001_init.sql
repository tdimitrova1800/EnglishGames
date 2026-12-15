-- EnglishGames: initial schema
-- Players are created only by the teacher (edge function manage-students).
-- Clients never write to tables directly: every change goes through the
-- security-definer functions below, which validate the values.

-- ---------------------------------------------------------------- tables
create table public.games (
  id         text primary key,
  max_level  int  not null check (max_level between 1 and 50)
);

create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  nick       text not null check (char_length(nick) between 2 and 20),
  role       text not null default 'student' check (role in ('student', 'teacher')),
  created_at timestamptz not null default now()
);
create unique index profiles_nick_lower on public.profiles (lower(nick));

create table public.shop_items (
  game_id text not null references public.games (id) on delete cascade,
  item_id text not null,
  kind    text not null check (kind in ('trail', 'hero', 'ball')),
  price   int  not null check (price >= 0),
  primary key (game_id, item_id)
);

create table public.wallets (
  player_id  uuid not null references public.profiles (id) on delete cascade,
  game_id    text not null references public.games (id) on delete cascade,
  xp         int  not null default 0 check (xp >= 0),
  coins      int  not null default 0 check (coins >= 0),
  owned      text[] not null default '{}',
  equipped   jsonb  not null default '{}'::jsonb,
  speed      smallint not null default 1 check (speed between 0 and 2),
  updated_at timestamptz not null default now(),
  primary key (player_id, game_id)
);

create table public.level_runs (
  id           bigint generated always as identity primary key,
  player_id    uuid not null references public.profiles (id) on delete cascade,
  game_id      text not null references public.games (id) on delete cascade,
  level_no     int  not null,
  correct      int  not null,
  total        int  not null,
  goals        int  not null,
  shots        int  not null,
  crashed      boolean not null,
  pct          int  not null,
  stars        smallint not null,
  xp_gained    int  not null,
  coins_gained int  not null,
  duration_s   int,
  created_at   timestamptz not null default now()
);
create index level_runs_player on public.level_runs (player_id, game_id, level_no);

create table public.answers (
  id          bigint generated always as identity primary key,
  run_id      bigint not null references public.level_runs (id) on delete cascade,
  player_id   uuid not null references public.profiles (id) on delete cascade,
  game_id     text not null,
  question_id text not null check (char_length(question_id) <= 20),
  correct     boolean not null,
  created_at  timestamptz not null default now()
);
create index answers_player on public.answers (player_id, game_id);

create table public.client_errors (
  id         bigint generated always as identity primary key,
  player_id  uuid default auth.uid(),
  game_id    text check (char_length(game_id) <= 40),
  message    text not null check (char_length(message) <= 2000),
  page       text check (char_length(page) <= 300),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- lock down
alter table public.games         enable row level security;
alter table public.profiles      enable row level security;
alter table public.shop_items    enable row level security;
alter table public.wallets       enable row level security;
alter table public.level_runs    enable row level security;
alter table public.answers       enable row level security;
alter table public.client_errors enable row level security;

revoke all on all tables in schema public from anon, authenticated;

-- ---------------------------------------------------------------- helpers
create or replace function public.is_player() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;

create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'teacher');
$$;

-- ---------------------------------------------------------------- read access (RLS)
grant select on public.games, public.shop_items to authenticated;
create policy "players read games" on public.games for select to authenticated using (public.is_player());
create policy "players read shop"  on public.shop_items for select to authenticated using (public.is_player());

grant select on public.profiles, public.wallets, public.level_runs, public.answers to authenticated;
create policy "own or teacher" on public.profiles   for select to authenticated using (id = auth.uid() or public.is_teacher());
create policy "own or teacher" on public.wallets    for select to authenticated using (player_id = auth.uid() or public.is_teacher());
create policy "own or teacher" on public.level_runs for select to authenticated using (player_id = auth.uid() or public.is_teacher());
create policy "own or teacher" on public.answers    for select to authenticated using (player_id = auth.uid() or public.is_teacher());

grant insert (game_id, message, page) on public.client_errors to authenticated;
grant select on public.client_errors to authenticated;
create policy "players log errors" on public.client_errors for insert to authenticated
  with check (public.is_player() and player_id = auth.uid());
create policy "teacher reads errors" on public.client_errors for select to authenticated using (public.is_teacher());

-- ---------------------------------------------------------------- game functions
create or replace function public.ensure_wallet(p_game text) returns public.wallets
language plpgsql security definer set search_path = '' as $$
declare w public.wallets;
begin
  if not public.is_player() then raise exception 'not a player' using errcode = '42501'; end if;
  if not exists (select 1 from public.games where id = p_game) then raise exception 'unknown game'; end if;
  insert into public.wallets (player_id, game_id) values (auth.uid(), p_game) on conflict do nothing;
  select * into w from public.wallets where player_id = auth.uid() and game_id = p_game;
  return w;
end $$;

-- Everything the game needs after login, in one call.
create or replace function public.get_state(p_game text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.wallets; best jsonb; me public.profiles;
begin
  w := public.ensure_wallet(p_game);
  select * into me from public.profiles where id = auth.uid();
  select coalesce(jsonb_object_agg(level_no, jsonb_build_object(
           'pct', max_pct, 'stars', max_stars, 'att', att, 'last', last_pct)), '{}'::jsonb)
    into best
    from (select level_no, max(pct) max_pct, max(stars) max_stars, count(*) att,
                 (array_agg(pct order by created_at desc))[1] last_pct
            from public.level_runs where player_id = auth.uid() and game_id = p_game
           group by level_no) s;
  return jsonb_build_object('nick', me.nick, 'role', me.role, 'xp', w.xp, 'coins', w.coins,
    'owned', to_jsonb(w.owned), 'equipped', w.equipped, 'speed', w.speed, 'best', best);
end $$;

-- Records a finished level. The server recalculates stars and caps the
-- XP and coins a single run can give, so changing the page cannot give
-- a player unlimited points.
create or replace function public.finish_level(
  p_game text, p_level int, p_correct int, p_total int, p_goals int, p_shots int,
  p_crashed boolean, p_xp int, p_coins int, p_answers jsonb, p_duration int default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.games; won boolean; v_pct int; v_stars int; xp_gain int; coin_gain int; run_id bigint; a jsonb;
begin
  if not public.is_player() then raise exception 'not a player' using errcode = '42501'; end if;
  select * into g from public.games where id = p_game;
  if g.id is null then raise exception 'unknown game'; end if;
  if p_level < 1 or p_level > g.max_level then raise exception 'bad level'; end if;
  if p_total < 1 or p_total > 80 or p_correct < 0 or p_correct > p_total then raise exception 'bad score'; end if;
  if p_shots < 0 or p_shots > 5 or p_goals < 0 or p_goals > p_shots then raise exception 'bad goals'; end if;
  if p_xp < 0 or p_coins < 0 then raise exception 'bad values'; end if;
  if jsonb_typeof(coalesce(p_answers, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_answers, '[]'::jsonb)) > 100 then
    raise exception 'bad answers';
  end if;
  -- a level takes well over 20 seconds; faster repeats are not real play
  if exists (select 1 from public.level_runs where player_id = auth.uid()
             and created_at > now() - interval '20 seconds') then
    raise exception 'too fast' using errcode = 'P0001';
  end if;

  won     := not p_crashed and p_goals >= 3;
  v_pct   := round(100.0 * p_correct / p_total);
  v_stars := case when not won then 0 when v_pct >= 90 then 3 when v_pct >= 70 then 2 else 1 end;
  xp_gain   := least(p_xp, p_correct * 30) + v_stars * 20 + case when won then 30 else 0 end;
  coin_gain := least(p_coins, 100 + p_total * 40) + v_stars * 15;

  perform public.ensure_wallet(p_game);
  insert into public.level_runs (player_id, game_id, level_no, correct, total, goals, shots, crashed,
                                 pct, stars, xp_gained, coins_gained, duration_s)
  values (auth.uid(), p_game, p_level, p_correct, p_total, p_goals, p_shots, p_crashed,
          v_pct, v_stars, xp_gain, coin_gain, p_duration)
  returning id into run_id;

  for a in select * from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) loop
    insert into public.answers (run_id, player_id, game_id, question_id, correct)
    values (run_id, auth.uid(), p_game, left(a->>'q', 20), coalesce((a->>'ok')::boolean, false));
  end loop;

  update public.wallets set xp = xp + xp_gain, coins = coins + coin_gain, updated_at = now()
   where player_id = auth.uid() and game_id = p_game;

  return jsonb_build_object('stars', v_stars, 'pct', v_pct, 'won', won,
                            'xp_gained', xp_gain, 'coins_gained', coin_gain, 'state', public.get_state(p_game));
end $$;

create or replace function public.buy_item(p_game text, p_item text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare it public.shop_items; w public.wallets;
begin
  w := public.ensure_wallet(p_game);
  select * into it from public.shop_items where game_id = p_game and item_id = p_item;
  if it.item_id is null then raise exception 'unknown item'; end if;
  if p_item = any (w.owned) then raise exception 'already owned'; end if;
  if w.coins < it.price then raise exception 'not enough coins'; end if;
  update public.wallets
     set coins = coins - it.price, owned = array_append(owned, p_item),
         equipped = equipped || jsonb_build_object(it.kind, p_item), updated_at = now()
   where player_id = auth.uid() and game_id = p_game;
  return public.get_state(p_game);
end $$;

create or replace function public.set_prefs(p_game text, p_equipped jsonb, p_speed int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.wallets; k text; v jsonb;
begin
  w := public.ensure_wallet(p_game);
  if p_speed is null or p_speed < 0 or p_speed > 2 then raise exception 'bad speed'; end if;
  if jsonb_typeof(p_equipped) <> 'object' then raise exception 'bad equipped'; end if;
  for k, v in select * from jsonb_each(p_equipped) loop
    if k not in ('trail', 'hero', 'ball') then raise exception 'bad slot'; end if;
    if jsonb_typeof(v) <> 'null' and not ((v #>> '{}') = any (w.owned)) then raise exception 'item not owned'; end if;
  end loop;
  update public.wallets set equipped = jsonb_strip_nulls(p_equipped), speed = p_speed, updated_at = now()
   where player_id = auth.uid() and game_id = p_game;
  return public.get_state(p_game);
end $$;

-- Leaderboard: nick, XP and stars only. Teachers are not listed.
create or replace function public.leaderboard(p_game text)
returns table (nick text, xp int, stars bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_player() then raise exception 'not a player' using errcode = '42501'; end if;
  return query
    select p.nick, w.xp,
           coalesce((select sum(ms) from (select max(r.stars) ms from public.level_runs r
                      where r.player_id = p.id and r.game_id = p_game group by r.level_no) s), 0)::bigint
      from public.wallets w join public.profiles p on p.id = w.player_id
     where w.game_id = p_game and p.role = 'student'
     order by w.xp desc limit 50;
end $$;

-- Teacher view: every student, best result per level, most missed questions.
create or replace function public.teacher_overview(p_game text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_teacher() then raise exception 'teachers only' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'nick', p.nick, 'created_at', p.created_at,
      'xp', coalesce(w.xp, 0), 'coins', coalesce(w.coins, 0),
      'last_played', (select max(created_at) from public.level_runs r where r.player_id = p.id and r.game_id = p_game),
      'best', coalesce((select jsonb_object_agg(level_no, jsonb_build_object('pct', mp, 'stars', ms, 'att', att))
                          from (select level_no, max(pct) mp, max(stars) ms, count(*) att from public.level_runs r
                                 where r.player_id = p.id and r.game_id = p_game group by level_no) b), '{}'::jsonb),
      'missed', coalesce((select jsonb_agg(jsonb_build_object('q', question_id, 'n', n) order by n desc)
                            from (select question_id, count(*) n from public.answers a
                                   where a.player_id = p.id and a.game_id = p_game and not a.correct
                                   group by question_id order by n desc limit 10) m), '[]'::jsonb)
    ) order by coalesce(w.xp, 0) desc)
      from public.profiles p
      left join public.wallets w on w.player_id = p.id and w.game_id = p_game
     where p.role = 'student'), '[]'::jsonb);
end $$;

-- Used by the GitHub keep-alive job so the free project is not paused.
create or replace function public.ping() returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.games;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.get_state(text), public.finish_level(text, int, int, int, int, int, boolean, int, int, jsonb, int),
  public.buy_item(text, text), public.set_prefs(text, jsonb, int), public.leaderboard(text),
  public.teacher_overview(text), public.is_player(), public.is_teacher() to authenticated;
revoke execute on function public.ensure_wallet(text) from authenticated;
grant execute on function public.ping() to anon, authenticated;

-- ---------------------------------------------------------------- data
insert into public.games (id, max_level) values ('heroflight', 10);
insert into public.shop_items (game_id, item_id, kind, price) values
  ('heroflight', 'trail_fire', 'trail', 60), ('heroflight', 'trail_bolt', 'trail', 80),
  ('heroflight', 'trail_toxic', 'trail', 80), ('heroflight', 'trail_rainbow', 'trail', 150),
  ('heroflight', 'hero_ninja', 'hero', 120), ('heroflight', 'hero_robot', 'hero', 120),
  ('heroflight', 'hero_mage', 'hero', 120), ('heroflight', 'ball_gold', 'ball', 100),
  ('heroflight', 'ball_fire', 'ball', 180);
