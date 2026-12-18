-- Prova di Sebot (17_sebot.sql) su un PostgreSQL qualsiasi.
-- Database con 00_finto_supabase.sql e db/01, 02, 04, 05, 06, 08, 10, 11, 12, 17, poi:
--   psql ... -f db/test/09_prova_sebot.sql
-- Ogni controllo è un ASSERT o un rifiuto atteso con il suo codice.

\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'valerio@test.it'),
  ('22222222-2222-2222-2222-222222222222', 'sebi@test.it'),
  ('33333333-3333-3333-3333-333333333333', 'senza-squadra@test.it')
on conflict do nothing;
insert into public.teams (id, name, sheet_name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Valerio', 'Valerio'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Sebi', 'Sebi')
on conflict do nothing;
insert into public.profiles (id, display_name, role, team_id) values
  ('11111111-1111-1111-1111-111111111111', 'Valerio', 'admin', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('22222222-2222-2222-2222-222222222222', 'Sebi', 'player', 'aaaaaaaa-0000-0000-0000-000000000002'),
  ('33333333-3333-3333-3333-333333333333', null, 'player', null)
on conflict (id) do update set display_name = excluded.display_name, role = excluded.role, team_id = excluded.team_id;

-- Tre giornate di Serie A con la giornata di lega corrispondente, e una senza:
--   17ª (lega 15): turno del weekend, prima partita venerdì 8 gennaio 2027 alle 20:45 (ora solare)
--   18ª (lega 16): la prima partita è domenica 28 marzo 2027 alle 12:30, il giorno del cambio
--                  d'ora: la vigilia è ancora in ora solare
--   19ª (lega 17): infrasettimanale, prima partita martedì 6 aprile 2027 alle 18:30
--   20ª: nessuna giornata di lega (niente promemoria)
insert into public.rounds (id, serie_a) values (15, 17), (16, 18), (17, 19) on conflict (id) do update set serie_a = excluded.serie_a;
insert into public.fixtures (id, matchday, home, away, kickoff, status) values
  (1701, 17, 'Inter', 'Como',       '2027-01-08 20:45 Europe/Rome', 'SCHEDULED'),
  (1702, 17, 'Milan', 'Lecce',      '2027-01-09 15:00 Europe/Rome', 'SCHEDULED'),
  (1703, 17, 'Napoli', 'Roma',      '2027-01-10 18:00 Europe/Rome', 'SCHEDULED'),
  (1801, 18, 'Juventus', 'Torino',  '2027-03-28 12:30 Europe/Rome', 'SCHEDULED'),
  (1802, 18, 'Lazio', 'Genoa',      '2027-03-28 15:00 Europe/Rome', 'SCHEDULED'),
  (1901, 19, 'Atalanta', 'Bologna', '2027-04-06 18:30 Europe/Rome', 'SCHEDULED'),
  (1902, 19, 'Parma', 'Pisa',       '2027-04-07 20:45 Europe/Rome', 'SCHEDULED'),
  (2001, 20, 'Cagliari', 'Verona',  '2027-04-10 15:00 Europe/Rome', 'SCHEDULED')
on conflict (id) do update set matchday = excluded.matchday, kickoff = excluded.kickoff;
select public.refresh_matchdays();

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
grant execute on function pg_temp.rifiuta(text, text) to authenticated, anon;

-- l'ora italiana di un invio
create or replace function pg_temp.ora(md int, t text) returns text language sql as $$
  select to_char(quando at time zone 'Europe/Rome', 'Dy DD/MM HH24:MI')
  from public.sebot_programma('2026-12-01'::timestamptz + (case when md = 17 then interval '38 days' when md = 18 then interval '117 days' else interval '126 days' end))
  where matchday = md and tipo = t
$$;
-- cosa c'è da mandare a quell'ora (italiana)
create or replace function pg_temp.da(t text) returns text language sql as $$
  select coalesce(string_agg(matchday || ':' || tipo, ',' order by matchday, tipo), '')
  from public.sebot_da_inviare((t || ' Europe/Rome')::timestamptz)
$$;

-- 1) Le ore: mail alle 9 e notifica alle 14 del giorno prima, l'altra 1h30 prima della partita
do $$ begin
  assert pg_temp.ora(17, 'mail') = 'Thu 07/01 09:00', 'mail della 17ª: ' || pg_temp.ora(17, 'mail');
  assert pg_temp.ora(17, 'notifica_giorno_prima') = 'Thu 07/01 14:00', pg_temp.ora(17, 'notifica_giorno_prima');
  assert pg_temp.ora(17, 'notifica_ora_prima') = 'Fri 08/01 19:15', 'un''ora prima del primo blocco (20:15): ' || pg_temp.ora(17, 'notifica_ora_prima');
  -- il giorno del cambio d'ora: la vigilia è in ora solare, la partita in ora legale
  assert pg_temp.ora(18, 'mail') = 'Sat 27/03 09:00', pg_temp.ora(18, 'mail');
  assert pg_temp.ora(18, 'notifica_ora_prima') = 'Sun 28/03 11:00', pg_temp.ora(18, 'notifica_ora_prima');
  assert (select quando from public.sebot_programma('2027-03-27') where matchday = 18 and tipo = 'mail') = '2027-03-27 08:00+00', 'alle 9 solari sono le 8 UTC';
  assert (select quando from public.sebot_programma('2027-03-28') where matchday = 18 and tipo = 'notifica_ora_prima') = '2027-03-28 09:00+00', 'alle 11 legali sono le 9 UTC';
  -- infrasettimanale
  assert pg_temp.ora(19, 'mail') = 'Mon 05/04 09:00', pg_temp.ora(19, 'mail');
  -- i dati del messaggio: prima partita, primo blocco, scadenza, squadre
  assert (select casa || '-' || fuori from public.sebot_programma('2027-01-07') where matchday = 17 limit 1) = 'Inter-Como';
  assert (select primo_blocco at time zone 'Europe/Rome' from public.sebot_programma('2027-01-07') where matchday = 17 limit 1) = '2027-01-08 20:15';
  assert (select scadenza at time zone 'Europe/Rome' from public.sebot_programma('2027-01-07') where matchday = 17 limit 1) = '2027-01-10 12:00', 'scadenza: domenica alle 12';
  assert (select giornata from public.sebot_programma('2027-01-07') where matchday = 17 limit 1) = 15, 'giornata di lega';
  -- la 20ª non ha una giornata di lega: niente
  assert not exists (select 1 from public.sebot_programma('2027-04-09') where matchday = 20), 'senza giornata di lega niente promemoria';
end $$;

-- 2) Cosa c'è da mandare, ora per ora
do $$ begin
  assert pg_temp.da('2027-01-07 08:59') = '', 'prima delle 9 niente';
  assert pg_temp.da('2027-01-07 09:00') = '17:mail', pg_temp.da('2027-01-07 09:00');
  assert pg_temp.da('2027-01-07 14:05') = '17:mail,17:notifica_giorno_prima', 'la mail non partita resta da mandare';
  assert pg_temp.da('2027-01-08 19:20') = '17:mail,17:notifica_ora_prima', 'all''ultima ora la notifica del giorno prima non parte più';
  assert pg_temp.da('2027-01-08 20:15') = '', 'dal primo blocco niente più';
end $$;

-- 3) Presa in carico, esito, ripetizioni
do $$ begin
  assert public.sebot_prendi(17::smallint, 'mail'), 'la prima volta si prende';
  assert not public.sebot_prendi(17::smallint, 'mail'), 'la seconda no: niente doppioni';
  assert pg_temp.da('2027-01-07 14:05') = '17:notifica_giorno_prima', 'la mail in corso non si riprende';
  perform public.sebot_fatto(17::smallint, 'mail', true, '{"mail":{"inviate":2}}');
  assert (select stato from public.sebot_invii where matchday = 17 and tipo = 'mail') = 'fatto';
  assert not public.sebot_prendi(17::smallint, 'mail'), 'fatta: non si riprende';
  -- un errore si riprova, al massimo 6 volte
  assert public.sebot_prendi(17::smallint, 'notifica_giorno_prima');
  perform public.sebot_fatto(17::smallint, 'notifica_giorno_prima', false, '{"errore":"rete"}');
  assert pg_temp.da('2027-01-07 14:10') = '17:notifica_giorno_prima', 'dopo un errore si riprova';
  for i in 2..6 loop
    assert public.sebot_prendi(17::smallint, 'notifica_giorno_prima'), 'tentativo ' || i;
    perform public.sebot_fatto(17::smallint, 'notifica_giorno_prima', false, '{"errore":"rete"}');
  end loop;
  assert (select tentativi from public.sebot_invii where matchday = 17 and tipo = 'notifica_giorno_prima') = 6;
  assert pg_temp.da('2027-01-07 15:00') = '', 'dopo 6 errori si lascia stare';
  -- rimasto a metà da più di 15 minuti: si riprende
  insert into public.sebot_invii (matchday, tipo, stato, at) values (19, 'mail', 'in_corso', now() - interval '20 minutes');
  assert public.sebot_prendi(19::smallint, 'mail'), 'a metà da 20 minuti si riprende';
  assert not public.sebot_prendi(19::smallint, 'mail'), 'appena ripreso no';
end $$;

-- 4) Destinatari: chi ha una squadra, con l'email
do $$ begin
  assert (select string_agg(nome || '<' || email || '>' || case when admin then '*' else '' end, ',' order by nome) from public.sebot_destinatari())
         = 'Sebi<sebi@test.it>,Valerio<valerio@test.it>*', (select string_agg(nome || email, ',') from public.sebot_destinatari());
end $$;

-- 5) Iscrizioni alle notifiche: ognuno le sue
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.sebot_iscrivi('https://push.esempio.it/v/abc', 'B' || repeat('x', 86), repeat('a', 22), 'iPhone · app');
select public.sebot_iscrivi('https://push.esempio.it/v/abc', 'B' || repeat('y', 86), repeat('b', 22), null);   -- rinnovo
select pg_temp.rifiuta($q$ select public.sebot_iscrivi('http://push.esempio.it/x', 'B' || repeat('x', 86), repeat('a', 22)) $q$, 'P0017');
select pg_temp.rifiuta($q$ select public.sebot_iscrivi('https://push.esempio.it/x', 'corta', repeat('a', 22)) $q$, 'P0017');
select pg_temp.rifiuta($q$ select p256dh from public.push_iscrizioni $q$, '42501');   -- le chiavi le legge solo il server
do $$ begin
  assert (select count(*) from public.push_iscrizioni) = 1, 'una riga per dispositivo';
  assert (select dispositivo from public.push_iscrizioni) = 'iPhone · app', 'il nome del dispositivo resta';
end $$;
-- stesso telefono, ora ci entra Sebi: il dispositivo passa a lui
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select public.sebot_iscrivi('https://push.esempio.it/v/abc', 'B' || repeat('z', 86), repeat('c', 22), 'iPhone · app');
select public.sebot_iscrivi('https://push.esempio.it/v/def', 'B' || repeat('z', 86), repeat('c', 22), 'Mac · Chrome');
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin
  assert (select count(*) from public.push_iscrizioni) = 0, 'Valerio non vede quelle di Sebi';
  assert public.sebot_disiscrivi('https://push.esempio.it/v/def') = 0, 'e non le può togliere';
end $$;
delete from public.push_iscrizioni;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  assert (select count(*) from public.push_iscrizioni) = 2, 'Sebi vede le sue due';
  assert public.sebot_disiscrivi('https://push.esempio.it/v/def') = 1, 'Sebi spegne il Mac';
end $$;
-- chi gioca non vede la configurazione, il registro (non è admin) e non chiama le funzioni del server
select pg_temp.rifiuta($q$ select * from public.sebot_config $q$, '42501');
select pg_temp.rifiuta($q$ select * from public.sebot_da_inviare() $q$, '42501');
select pg_temp.rifiuta($q$ select * from public.sebot_destinatari() $q$, '42501');
select pg_temp.rifiuta($q$ select public.sebot_prendi(17::smallint, 'mail') $q$, '42501');
do $$ begin assert (select count(*) from public.sebot_invii) = 0, 'il registro lo vede solo l''amministratore'; end $$;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
do $$ begin assert (select count(*) from public.sebot_invii) >= 3, 'l''amministratore vede il registro'; end $$;
set request.jwt.claim.sub = '';
select pg_temp.rifiuta($q$ select public.sebot_iscrivi('https://push.esempio.it/v/x', 'B' || repeat('x', 86), repeat('a', 22)) $q$, 'P0005');
reset role;

-- 6) permessi
do $$ begin
  assert not has_function_privilege('anon', 'public.sebot_iscrivi(text, text, text, text)', 'execute');
  assert has_function_privilege('authenticated', 'public.sebot_iscrivi(text, text, text, text)', 'execute');
  assert has_function_privilege('service_role', 'public.sebot_da_inviare(timestamptz)', 'execute');
  assert not has_function_privilege('authenticated', 'public.sebot_fatto(smallint, text, boolean, jsonb)', 'execute');
  assert not has_table_privilege('anon', 'public.push_iscrizioni', 'select');
  assert not has_table_privilege('authenticated', 'public.sebot_config', 'select');
end $$;

-- 7) si riesegue senza errori e senza perdere niente
\i db/17_sebot.sql
do $$ begin
  assert (select count(*) from public.push_iscrizioni) = 1, 'rieseguire 17 non toglie le iscrizioni';
  assert (select stato from public.sebot_invii where matchday = 17 and tipo = 'mail') = 'fatto', 'né il registro';
end $$;

select 'ok  09_prova_sebot: ore italiane (anche al cambio d''ora), cosa parte e quando, niente doppioni, tentativi, destinatari, iscrizioni private, permessi' as esito;
