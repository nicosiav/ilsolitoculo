-- Prova dei voti di Simula legati all'account (16_simula_voti.sql) su un PostgreSQL qualsiasi.
-- Database con 00_finto_supabase.sql e db/01, 02, 16, poi:
--   psql ... -f db/test/08_prova_sim_voti.sql
-- Ogni controllo è un ASSERT o un rifiuto atteso con il suo codice.

\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111','valerio@test.it'),
  ('22222222-2222-2222-2222-222222222222','sebi@test.it')
on conflict do nothing;

create or replace function pg_temp.rifiuta(q text, codice text) returns text language plpgsql as $$
begin
  begin
    execute q;
  exception when others or assert_failure then
    if sqlstate <> codice then raise exception 'atteso % ma è arrivato % (%): %', codice, sqlstate, sqlerrm, q; end if;
    return sqlerrm;
  end;
  raise exception 'doveva essere rifiutato (%): %', codice, q;
end $$;
grant execute on function pg_temp.rifiuta(text, text) to authenticated;

-- 1) Valerio salva i suoi voti della 16ª, poi li cambia: una riga sola, l'ultima vince
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.salva_sim_voti(16, '{"voti":{"a":7.5,"b":"sv"},"campo":{"14:2":false}}');
select public.salva_sim_voti(16, '{"voti":{"a":8},"campo":{},"altro":"scartato"}');
do $$ begin
  assert (select count(*) from public.sim_voti) = 1, 'una riga per giornata';
  assert (select dati from public.sim_voti where matchday = 16) = '{"voti":{"a":8},"campo":{}}'::jsonb, 'si tengono solo voti e campo, gli ultimi';
end $$;

-- 2) Sebi non vede quelli di Valerio e non li può toccare
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin assert (select count(*) from public.sim_voti) = 0, 'Sebi non vede i voti di Valerio'; end $$;
select public.salva_sim_voti(16, '{"voti":{"a":4}}');
update public.sim_voti set dati = '{}' where user_id = '11111111-1111-1111-1111-111111111111';
delete from public.sim_voti where user_id = '11111111-1111-1111-1111-111111111111';
select pg_temp.rifiuta($q$ insert into public.sim_voti (user_id, matchday, dati) values ('11111111-1111-1111-1111-111111111111', 17, '{}') $q$, '42501');
reset role;
do $$ begin
  assert (select dati -> 'voti' ->> 'a' from public.sim_voti where user_id = '11111111-1111-1111-1111-111111111111' and matchday = 16) = '8', 'i voti di Valerio restano i suoi';
  assert (select dati -> 'voti' ->> 'a' from public.sim_voti where user_id = '22222222-2222-2222-2222-222222222222' and matchday = 16) = '4', 'Sebi ha i suoi';
end $$;

-- 3) giornata nuova: quelle più vecchie di due si cancellano
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.salva_sim_voti(17, '{"voti":{}}');
select public.salva_sim_voti(19, '{"voti":{"c":6}}');
do $$ begin
  assert (select array_agg(matchday order by matchday) from public.sim_voti) = array[17,19]::smallint[], 'la 16ª è andata, restano 17 e 19';
end $$;

-- 4) rifiuti: senza account, giornata fuori scala, dati non oggetto
select pg_temp.rifiuta($q$ select public.salva_sim_voti(0, '{}') $q$, 'P0016');
select pg_temp.rifiuta($q$ select public.salva_sim_voti(16, '[1,2]') $q$, 'P0016');
set request.jwt.claim.sub = '';
select pg_temp.rifiuta($q$ select public.salva_sim_voti(16, '{}') $q$, 'P0005');
reset role;

-- 5) permessi
do $$ begin
  assert not has_function_privilege('anon', 'public.salva_sim_voti(int, jsonb)', 'execute');
  assert has_function_privilege('authenticated', 'public.salva_sim_voti(int, jsonb)', 'execute');
  assert not has_table_privilege('anon', 'public.sim_voti', 'select');
end $$;

-- 6) si riesegue senza errori e senza perdere niente
\i db/16_simula_voti.sql
do $$ begin assert (select count(*) from public.sim_voti) = 3, 'rieseguire 16 non cancella i voti'; end $$;

select 'ok  08_prova_sim_voti: voti legati all''account, privati, una riga per giornata, pulizia, permessi' as esito;
