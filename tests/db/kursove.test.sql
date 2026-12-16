-- Проверки за сигурност на асистента за курсовете (схема kursove).
-- Върви в една транзакция и се връща назад – не оставя данни.
begin;

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if ok is not true then raise exception 'TEST FAILED: %', what; end if; end $$;
create or replace function pg_temp.fails(stmt text, what text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then return; end;
  raise exception 'TEST FAILED (should have been refused): %', what;
end $$;

-- тестово парче с вектор от 1024 числа
create temp table t_vec as select '[' || array_to_string(array_fill(0.1::real, array[1024]), ',') || ']' as v;
create temp table t_tok as select value as tok from kursove.config where key = 'ingest_token';
grant select on t_vec, t_tok to anon;

set local role anon;

-- посетителят не вижда таблиците
select pg_temp.fails($$select * from kursove.chunks$$, 'anon reads chunks');
select pg_temp.fails($$select * from kursove.qa_log$$, 'anon reads the question log');
select pg_temp.fails($$select * from kursove.config$$, 'anon reads the ingest token');

-- без токен не може да се променят правилата
select pg_temp.fails(
  format($$select public.kursove_replace_source('wrong', 'x.md', '[{"chunk_index":0,"title":"t","content":"c","embedding":"%s"}]')$$, (select v from t_vec)),
  'replace with wrong token');
select pg_temp.fails($$select public.kursove_keep_sources('wrong', array['x.md'])$$, 'keep_sources with wrong token');

-- с правилния токен – работи
select pg_temp.check(
  public.kursove_replace_source((select tok from t_tok), 'x.md',
    jsonb_build_array(jsonb_build_object('chunk_index', 0, 'title', 'Тест', 'content', 'Тестово правило', 'embedding', (select v from t_vec)))) = 1,
  'replace with correct token');

-- търсене и дневник
select pg_temp.check((select count(*) from public.kursove_match((select v from t_vec)::extensions.vector, 5)) = 1, 'match finds the chunk');
select pg_temp.check((select similarity from public.kursove_match((select v from t_vec)::extensions.vector, 5)) > 0.99, 'same vector = similarity 1');
select public.kursove_log('въпрос', 'отговор', '[]'::jsonb, 0.5, 'test', true);
select pg_temp.fails($$select count(*) from kursove.qa_log$$, 'anon still cannot read the log after writing');

reset role;
select pg_temp.check((select count(*) from kursove.qa_log where question = 'въпрос') = 1, 'log row written');

select 'ALL DB TESTS PASSED' as result;
rollback;
