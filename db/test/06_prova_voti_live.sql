-- Prova dei voti provvisori della giornata (14_voti_live.sql) su un PostgreSQL qualsiasi.
-- Database con 00_finto_supabase.sql e db/01, 02, 05, 06, 14, poi:
--   psql ... -f db/test/06_prova_voti_live.sql
-- Ogni controllo è un ASSERT o un rifiuto atteso con il suo codice: se qualcosa non
-- torna lo script si ferma.

\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into public.teams (name, sheet_name) values ('Valerio','Valerio'), ('Sebi','Sebi') on conflict do nothing;
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111','valerio@test.it'),
  ('22222222-2222-2222-2222-222222222222','sebi@test.it')
on conflict do nothing;
update public.profiles set display_name = 'Valerio', role = 'player', team_id = (select id from public.teams where name = 'Valerio')
where id = '11111111-1111-1111-1111-111111111111';
update public.profiles set display_name = 'Sebi', role = 'admin', team_id = (select id from public.teams where name = 'Sebi')
where id = '22222222-2222-2222-2222-222222222222';

insert into public.players (team_id, slot, role, name, club)
select (select id from public.teams where name = 'Valerio'), s, r, n, c from (values
  (1,'P','Skorupski','Bologna'), (5,'D','Zappacosta','Atalanta'), (15,'C','Zaccagni','Lazio'), (25,'A','Libra','Bologna')
) v(s, r, n, c)
on conflict do nothing;
insert into public.matchdays (id, label, deadline) values (15, 'Giornata 15', now() + interval '1 day'), (16, 'Giornata 16', now() + interval '8 days')
on conflict (id) do nothing;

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
create or replace function pg_temp.pid(n text) returns uuid language sql as $$ select id from public.players where name = n $$;
create or replace function pg_temp.carico(md int, squadre text) returns jsonb language sql as $$
  select jsonb_build_object('matchday', md, 'file', 'Voti_Giornata_' || md || '.xlsx', 'giornata', md,
    'squadre', to_jsonb(string_to_array(squadre, ',')),
    'righe', jsonb_build_array(
      jsonb_build_object('player_id', pg_temp.pid('Skorupski'), 'nome', 'Skorupski', 'club', 'Bologna', 'ruolo', 'P', 'voto', 6, 'gol_subiti', 2, 'fantavoto', 4),
      jsonb_build_object('player_id', pg_temp.pid('Zaccagni'), 'nome', 'Zaccagni', 'club', 'Lazio', 'ruolo', 'C', 'voto', 7, 'gol', 1, 'fantavoto', 10),
      jsonb_build_object('player_id', pg_temp.pid('Libra'), 'nome', 'Libra', 'club', 'Bologna', 'ruolo', 'A', 'voto', null, 'ufficio', true, 'fantavoto', null),
      jsonb_build_object('player_id', pg_temp.pid('Zaccagni'), 'nome', 'Zaccagni', 'club', 'Lazio', 'ruolo', 'C', 'voto', 7, 'gol', 1, 'fantavoto', 10),
      jsonb_build_object('player_id', gen_random_uuid(), 'nome', 'Fuori rosa', 'club', 'Inter', 'ruolo', 'D', 'voto', 6, 'fantavoto', 6),
      jsonb_build_object('player_id', null, 'nome', 'Nessuno', 'club', 'Inter', 'ruolo', 'D', 'voto', 6, 'fantavoto', 6)))
$$;

-- 1) solo l'amministratore carica e svuota
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.rifiuta($q$ select public.import_voti_live(pg_temp.carico(15, 'Bologna,Lazio')) $q$, 'P0005');
select pg_temp.rifiuta($q$ select public.svuota_voti_live() $q$, 'P0005');

-- 2) caricamento: solo i giocatori in rosa, una riga per giocatore, 6* senza voto
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$
declare r jsonb := public.import_voti_live(pg_temp.carico(15, 'Bologna, Lazio,Bologna'));
begin
  assert (r ->> 'righe')::int = 3, 'righe: ' || r;
  assert (r ->> 'squadre')::int = 2, 'squadre: ' || r;
  assert (select count(*) from public.voti_live) = 3;
  assert (select fantavoto from public.voti_live where nome = 'Skorupski') = 4;
  assert (select gol_subiti from public.voti_live where nome = 'Skorupski') = 2;
  assert (select gol from public.voti_live where nome = 'Zaccagni') = 1;
  assert (select voto is null and ufficio and fantavoto is null from public.voti_live where nome = 'Libra'), 'Libra 6* senza voto';
  assert (select squadre = '{Bologna,Lazio}' from public.voti_live_meta where matchday = 15), 'squadre del file';
  assert (select caricati_da = '22222222-2222-2222-2222-222222222222' and righe = 3 and giornata_file = 15 from public.voti_live_meta);
end $$;

-- 3) rifiuti: giornata sconosciuta, file senza partite
select pg_temp.rifiuta($q$ select public.import_voti_live(pg_temp.carico(99, 'Bologna')) $q$, 'P0016');
select pg_temp.rifiuta($q$ select public.import_voti_live(pg_temp.carico(15, '')) $q$, 'P0006');
do $$ begin assert (select count(*) from public.voti_live) = 3, 'un caricamento rifiutato non tocca i voti'; end $$;

-- 4) un nuovo caricamento sostituisce il precedente, anche di un'altra giornata
do $$ begin
  perform public.import_voti_live(pg_temp.carico(15, 'Bologna,Lazio,Inter'));
  assert (select count(*) from public.voti_live_meta) = 1;
  assert (select cardinality(squadre) from public.voti_live_meta) = 3;
  perform public.import_voti_live(pg_temp.carico(16, 'Lazio'));
  assert (select count(*) from public.voti_live where matchday = 15) = 0, 'la giornata vecchia se ne va';
  assert (select count(*) from public.voti_live where matchday = 16) = 3;
  assert (select matchday from public.voti_live_meta) = 16;
end $$;

-- 5) permessi: chi gioca legge, nessuno scrive le tabelle direttamente
do $$ begin
  assert has_table_privilege('authenticated', 'public.voti_live', 'select');
  assert not has_table_privilege('authenticated', 'public.voti_live', 'insert');
  assert not has_table_privilege('authenticated', 'public.voti_live_meta', 'update');
  assert not has_table_privilege('anon', 'public.voti_live', 'select');
  assert has_function_privilege('authenticated', 'public.import_voti_live(jsonb)', 'execute');
  assert not has_function_privilege('anon', 'public.import_voti_live(jsonb)', 'execute');
  assert not has_function_privilege('anon', 'public.svuota_voti_live()', 'execute');
end $$;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin assert (select count(*) from public.voti_live) = 3, 'chi gioca legge i voti'; end $$;
select pg_temp.rifiuta($q$ insert into public.voti_live (matchday, player_id, nome) values (16, pg_temp.pid('Libra'), 'x') $q$, '42501');
reset role;

-- 6) svuota (amministratore)
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select public.svuota_voti_live();
do $$ begin
  assert (select count(*) from public.voti_live) = 0;
  assert (select count(*) from public.voti_live_meta) = 0;
end $$;

-- 7) lo script si può rieseguire
\ir ../14_voti_live.sql
do $$ begin assert to_regclass('public.voti_live') is not null; end $$;

\echo 'tutto ok: voti provvisori della giornata'
