-- Асистент за курсовете (RAG): отделна схема kursove, не засяга таблиците на игрите.
-- Посетителите нямат достъп до таблиците – само до 4 функции по-долу.
create extension if not exists vector with schema extensions;

create schema if not exists kursove;
revoke all on schema kursove from public, anon, authenticated;

create table kursove.chunks (
  id bigserial primary key,
  source text not null,                        -- файл с правило, напр. otkaz-i-vrashtane.md
  chunk_index int not null,
  title text,
  content text not null,
  embedding extensions.vector(1024) not null,  -- @cf/baai/bge-m3
  updated_at timestamptz not null default now()
);
create index chunks_source_idx on kursove.chunks(source);

create table kursove.qa_log (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  question text not null,
  answer text,
  sources jsonb,                               -- намерените парчета и сходството им
  top_similarity real,
  model text,
  answered boolean                             -- false = прехвърлено на Татяна
);

create table kursove.config (key text primary key, value text not null);
insert into kursove.config(key, value)
values ('ingest_token', encode(extensions.gen_random_bytes(24), 'hex'));

alter table kursove.chunks enable row level security;
alter table kursove.qa_log enable row level security;
alter table kursove.config enable row level security;

-- Търсене по смисъл
create or replace function public.kursove_match(query_embedding extensions.vector(1024), match_count int default 5)
returns table (source text, title text, content text, similarity real)
language sql stable security definer
set search_path = kursove, extensions, pg_catalog
as $$
  select c.source, c.title, c.content, (1 - (c.embedding <=> query_embedding))::real
  from kursove.chunks c
  order by c.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 10);
$$;

-- Дневник на въпросите (само добавяне)
create or replace function public.kursove_log(p_question text, p_answer text, p_sources jsonb, p_top real, p_model text, p_answered boolean)
returns void
language sql volatile security definer
set search_path = kursove, extensions, pg_catalog
as $$
  insert into kursove.qa_log(question, answer, sources, top_similarity, model, answered)
  values (left(p_question, 1000), left(p_answer, 4000), p_sources, p_top, left(p_model, 100), p_answered);
$$;

-- Подмяна на парчетата на един файл (само с токена от kursove.config)
create or replace function public.kursove_replace_source(p_token text, p_source text, p_chunks jsonb)
returns int
language plpgsql volatile security definer
set search_path = kursove, extensions, pg_catalog
as $$
declare n int;
begin
  if p_token is distinct from (select value from kursove.config where key = 'ingest_token') then
    raise exception 'unauthorized';
  end if;
  delete from kursove.chunks where source = p_source;
  insert into kursove.chunks(source, chunk_index, title, content, embedding)
  select p_source, x.chunk_index, x.title, x.content, x.embedding::extensions.vector
  from jsonb_to_recordset(p_chunks) as x(chunk_index int, title text, content text, embedding text);
  get diagnostics n = row_count;
  return n;
end $$;

-- Махане на парчета от изтрити файлове
create or replace function public.kursove_keep_sources(p_token text, p_sources text[])
returns int
language plpgsql volatile security definer
set search_path = kursove, extensions, pg_catalog
as $$
declare n int;
begin
  if p_token is distinct from (select value from kursove.config where key = 'ingest_token') then
    raise exception 'unauthorized';
  end if;
  delete from kursove.chunks where not (source = any(p_sources));
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.kursove_match(extensions.vector, int) from public;
revoke all on function public.kursove_log(text, text, jsonb, real, text, boolean) from public;
revoke all on function public.kursove_replace_source(text, text, jsonb) from public;
revoke all on function public.kursove_keep_sources(text, text[]) from public;
grant execute on function public.kursove_match(extensions.vector, int) to anon;
grant execute on function public.kursove_log(text, text, jsonb, real, text, boolean) to anon;
grant execute on function public.kursove_replace_source(text, text, jsonb) to anon;
grant execute on function public.kursove_keep_sources(text, text[]) to anon;
