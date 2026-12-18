-- Sebot: il promemoria della formazione.
--
-- Prima di ogni giornata Sebot manda a tutti i partecipanti, abbiano già schierato o no:
--   - una mail, il giorno prima della prima partita alle 9:00;
--   - una notifica sull'app, il giorno prima alle 14:00;
--   - una notifica un'ora prima del primo blocco, cioè 1h30 prima della prima partita
--     (i primi giocatori si bloccano 30 minuti prima della loro partita).
-- Le ore sono italiane. Le manda la funzione "sebot" (supabase/functions/sebot), che
-- questo script fa chiamare ogni 5 minuti, ma solo quando c'è davvero qualcosa da mandare.
--
-- Qui ci sono:
--   push_iscrizioni   i telefoni e i computer che hanno attivato le notifiche
--                     (ognuno vede e toglie solo i suoi);
--   sebot_invii       cosa è già partito, una riga per giornata e tipo: niente doppioni;
--   sebot_config      le chiavi delle notifiche, che la funzione crea da sola la prima
--                     volta (le legge solo il server);
--   le funzioni che dicono cosa c'è da mandare e a chi.
--
-- Da eseguire una volta nel SQL Editor, dopo 12_scadenze.sql e dopo aver pubblicato la
-- funzione "sebot". Non c'è niente da sostituire: indirizzo del progetto e parola
-- d'ordine li prende dalla schedulazione del calendario (07_cron.sql). Si può rieseguire.

-- 1) I dispositivi con le notifiche attive -------------------------------------------
create table if not exists public.push_iscrizioni (
  id              bigint generated always as identity primary key,
  user_id         uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  dispositivo     text,
  creata_at       timestamptz not null default now(),
  vista_at        timestamptz not null default now(),
  ultimo_invio_at timestamptz,
  errori          int not null default 0
);
create index if not exists push_iscrizioni_user_idx on public.push_iscrizioni (user_id);

alter table public.push_iscrizioni enable row level security;
drop policy if exists push_iscrizioni_proprie on public.push_iscrizioni;
create policy push_iscrizioni_proprie on public.push_iscrizioni for select to authenticated
  using (user_id = auth.uid());
drop policy if exists push_iscrizioni_togli on public.push_iscrizioni;
create policy push_iscrizioni_togli on public.push_iscrizioni for delete to authenticated
  using (user_id = auth.uid());
revoke all on public.push_iscrizioni from anon, authenticated;
grant select (id, dispositivo, creata_at, vista_at, ultimo_invio_at, endpoint), delete on public.push_iscrizioni to authenticated;

-- Attiva le notifiche su questo dispositivo (o le rinnova). Se il dispositivo era di un
-- altro account (stesso telefono, account diverso), ora è di chi lo sta usando.
create or replace function public.sebot_iscrivi(p_endpoint text, p_p256dh text, p_auth text, p_dispositivo text default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Devi entrare con il tuo account' using errcode = 'P0005';
  end if;
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{80,100}=*$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{16,32}=*$' then
    raise exception 'Iscrizione alle notifiche non valida' using errcode = 'P0017';
  end if;
  insert into public.push_iscrizioni (user_id, endpoint, p256dh, auth, dispositivo)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_dispositivo, 80))
  on conflict (endpoint) do update set
    user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    dispositivo = coalesce(excluded.dispositivo, public.push_iscrizioni.dispositivo),
    vista_at = now(), errori = 0
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.sebot_iscrivi(text, text, text, text) from public, anon;
grant execute on function public.sebot_iscrivi(text, text, text, text) to authenticated;

-- Spegne le notifiche su questo dispositivo
create or replace function public.sebot_disiscrivi(p_endpoint text) returns int
language sql security definer set search_path = public as $$
  with d as (delete from public.push_iscrizioni where endpoint = p_endpoint and user_id = auth.uid() returning 1)
  select count(*)::int from d
$$;
revoke all on function public.sebot_disiscrivi(text) from public, anon;
grant execute on function public.sebot_disiscrivi(text) to authenticated;

-- 2) Cosa è già partito ---------------------------------------------------------------
create table if not exists public.sebot_invii (
  matchday   smallint not null,                    -- giornata di Serie A
  tipo       text not null check (tipo in ('mail', 'notifica_giorno_prima', 'notifica_ora_prima')),
  stato      text not null default 'in_corso' check (stato in ('in_corso', 'fatto', 'errore')),
  tentativi  int not null default 1,
  at         timestamptz not null default now(),
  esito      jsonb,
  primary key (matchday, tipo)
);
alter table public.sebot_invii enable row level security;
drop policy if exists sebot_invii_admin on public.sebot_invii;
create policy sebot_invii_admin on public.sebot_invii for select to authenticated using (public.is_admin());
revoke all on public.sebot_invii from anon, authenticated;
grant select on public.sebot_invii to authenticated;

-- 3) Le chiavi delle notifiche (le crea la funzione; solo il server le legge) ----------
create table if not exists public.sebot_config (
  id             int primary key default 1 check (id = 1),
  vapid_pubblica text not null,
  vapid_privata  jsonb not null,
  creata_at      timestamptz not null default now()
);
alter table public.sebot_config enable row level security;
revoke all on public.sebot_config from anon, authenticated;

-- 4) Quando parte cosa ----------------------------------------------------------------
-- Per ogni giornata di Serie A che corrisponde a una giornata di lega, con la prima
-- partita fra ieri e i prossimi tre giorni: i tre invii con la loro ora. Un invio è da
-- fare quando la sua ora è passata, i primi giocatori non sono ancora bloccati e non è
-- già partito (o è fallito meno di 6 volte, o è rimasto a metà da più di 15 minuti).
-- La notifica del giorno prima non parte più se è già ora di quella dell'ultima ora.
create or replace function public.sebot_programma(p_ora timestamptz default now())
returns table (matchday smallint, giornata smallint, tipo text, quando timestamptz,
               prima_partita timestamptz, primo_blocco timestamptz, scadenza timestamptz,
               casa text, fuori text)
language sql stable security definer set search_path = public as $$
  with g as (
    select m.id md, r.id giornata, m.first_kickoff k, m.scadenza,
           (m.first_kickoff at time zone 'Europe/Rome')::date - 1 vigilia
    from public.matchdays m
    join public.rounds r on r.serie_a = m.id
    where m.first_kickoff is not null
      and m.first_kickoff between p_ora - interval '1 day' and p_ora + interval '3 days'
  )
  select g.md, g.giornata, t.tipo, t.quando, g.k, g.k - interval '30 minutes', g.scadenza, p.home, p.away
  from g
  cross join lateral (values
    ('mail',                  (g.vigilia + time '09:00') at time zone 'Europe/Rome'),
    ('notifica_giorno_prima', (g.vigilia + time '14:00') at time zone 'Europe/Rome'),
    ('notifica_ora_prima',    g.k - interval '90 minutes')
  ) t(tipo, quando)
  left join lateral (
    select f.home, f.away from public.partite_della_giornata(g.md) f order by f.kickoff, f.id limit 1
  ) p on true
$$;

create or replace function public.sebot_da_inviare(p_ora timestamptz default now())
returns table (matchday smallint, giornata smallint, tipo text, quando timestamptz,
               prima_partita timestamptz, primo_blocco timestamptz, scadenza timestamptz,
               casa text, fuori text)
language sql stable security definer set search_path = public as $$
  select p.* from public.sebot_programma(p_ora) p
  where p_ora >= p.quando
    and p_ora < p.primo_blocco
    and not (p.tipo = 'notifica_giorno_prima' and p_ora >= p.prima_partita - interval '90 minutes')
    and not exists (
      select 1 from public.sebot_invii i
      where i.matchday = p.matchday and i.tipo = p.tipo
        and (i.stato = 'fatto'
             or (i.stato = 'errore' and i.tentativi >= 6)
             or (i.stato = 'in_corso' and i.at > now() - interval '15 minutes'))
    )
  order by p.quando
$$;

-- Prende in carico un invio: true solo per chi lo prende (niente doppioni se la
-- funzione gira due volte insieme).
create or replace function public.sebot_prendi(p_matchday smallint, p_tipo text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  insert into public.sebot_invii (matchday, tipo) values (p_matchday, p_tipo)
  on conflict on constraint sebot_invii_pkey do update
    set stato = 'in_corso', tentativi = public.sebot_invii.tentativi + 1, at = now()
    where public.sebot_invii.stato = 'errore'
       or (public.sebot_invii.stato = 'in_corso' and public.sebot_invii.at < now() - interval '15 minutes')
  returning true into v_ok;
  return coalesce(v_ok, false);
end $$;

-- Com'è andata: ok = false rimette l'invio fra quelli da rifare (al massimo 6 volte)
create or replace function public.sebot_fatto(p_matchday smallint, p_tipo text, p_ok boolean, p_esito jsonb)
returns void
language sql security definer set search_path = public as $$
  update public.sebot_invii set stato = case when p_ok then 'fatto' else 'errore' end, at = now(), esito = p_esito
  where matchday = p_matchday and tipo = p_tipo
$$;

-- A chi: tutti i partecipanti con una squadra, con l'email dell'account
create or replace function public.sebot_destinatari()
returns table (user_id uuid, nome text, squadra text, email text, admin boolean)
language sql stable security definer set search_path = public, auth as $$
  select p.id, coalesce(nullif(p.display_name, ''), t.name), t.name, u.email::text, p.role = 'admin'
  from public.profiles p
  join public.teams t on t.id = p.team_id
  join auth.users u on u.id = p.id
  where u.email is not null
  order by t.name
$$;

-- Chi è chi sta chiamando la funzione (per la prova e per la chiave delle notifiche)
create or replace function public.sebot_utente(p_user uuid)
returns table (nome text, email text, admin boolean, squadra text)
language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(p.display_name, ''), t.name, split_part(u.email, '@', 1)), u.email::text, p.role = 'admin', t.name
  from public.profiles p join auth.users u on u.id = p.id left join public.teams t on t.id = p.team_id
  where p.id = p_user
$$;

-- I dispositivi a cui mandare (tutti, o quelli di un account per la prova) e com'è andata
create or replace function public.sebot_iscrizioni(p_user uuid default null)
returns table (id bigint, user_id uuid, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select i.id, i.user_id, i.endpoint, i.p256dh, i.auth from public.push_iscrizioni i
  where p_user is null or i.user_id = p_user order by i.id
$$;

-- ok: arrivate al servizio di notifiche; via: dispositivi che non esistono più (si
-- tolgono); errore: altri problemi (dopo 5 di fila il dispositivo si toglie)
create or replace function public.sebot_esito_push(p_ok bigint[], p_via bigint[], p_errore bigint[]) returns int
language plpgsql security definer set search_path = public as $$
declare v_tolte int;
begin
  update public.push_iscrizioni set ultimo_invio_at = now(), errori = 0 where id = any(coalesce(p_ok, '{}'));
  update public.push_iscrizioni set errori = errori + 1 where id = any(coalesce(p_errore, '{}'));
  with d as (delete from public.push_iscrizioni where id = any(coalesce(p_via, '{}')) or errori >= 5 returning 1)
  select count(*) into v_tolte from d;
  return v_tolte;
end $$;

-- Le chiavi delle notifiche: la funzione le crea la prima volta e le salva qui; se due
-- chiamate le creano insieme, vince la prima e tutte e due usano quella.
create or replace function public.sebot_chiavi()
returns table (vapid_pubblica text, vapid_privata jsonb)
language sql stable security definer set search_path = public as $$
  select c.vapid_pubblica, c.vapid_privata from public.sebot_config c where c.id = 1
$$;
create or replace function public.sebot_salva_chiavi(p_pubblica text, p_privata jsonb)
returns table (vapid_pubblica text, vapid_privata jsonb)
language plpgsql security definer set search_path = public as $$
begin
  insert into public.sebot_config (id, vapid_pubblica, vapid_privata) values (1, p_pubblica, p_privata)
  on conflict (id) do nothing;
  return query select c.vapid_pubblica, c.vapid_privata from public.sebot_config c where c.id = 1;
end $$;

do $$ declare f text; begin
  foreach f in array array['sebot_programma(timestamptz)', 'sebot_da_inviare(timestamptz)', 'sebot_prendi(smallint, text)',
                           'sebot_fatto(smallint, text, boolean, jsonb)', 'sebot_destinatari()', 'sebot_utente(uuid)',
                           'sebot_iscrizioni(uuid)', 'sebot_esito_push(bigint[], bigint[], bigint[])', 'sebot_chiavi()',
                           'sebot_salva_chiavi(text, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- 5) Ogni 5 minuti: se c'è qualcosa da mandare, chiama la funzione "sebot" ---------------
-- Indirizzo del progetto e parola d'ordine sono quelli della schedulazione del calendario
-- (07_cron.sql); la chiave anon (pubblica, la stessa del sito) serve solo a passare
-- dal portone delle funzioni.
do $$
declare v_cmd text; v_url text; v_secret text;
  v_anon text := 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpZ29uc3B0eHVhd25laGVib3R3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxNTU1OTYsImV4cCI6MjEwNTczMTU5Nn0.wVbu4qEJO6CGkbBaSGLRL-l6qooNoUyHZC5TiqJAhrA';
begin
  if to_regclass('cron.job') is null then
    raise notice 'Sebot: pg_cron non c''è (esegui prima 07_cron.sql). Tabelle e funzioni sono pronte, la schedulazione no.';
    return;
  end if;
  execute $q$ select command from cron.job where jobname = 'calendario-serie-a' $q$ into v_cmd;
  v_url    := substring(v_cmd from '(https://[a-z0-9]+\.supabase\.co)/functions/v1/');
  v_secret := substring(v_cmd from '''x-cron-secret''\s*,\s*''([^'']*)''');
  if v_url is null or v_secret is null or v_secret like '<%' then
    raise notice 'Sebot: non trovo la schedulazione del calendario (07_cron.sql) con indirizzo e parola d''ordine. Eseguila e poi riesegui questo script.';
    return;
  end if;
  perform cron.unschedule('sebot') where exists (select 1 from cron.job where jobname = 'sebot');
  perform cron.schedule('sebot', '*/5 * * * *', format($f$
    select net.http_post(
      url     := %L,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', %L, 'Authorization', %L),
      body    := '{}'::jsonb,
      timeout_milliseconds := 60000
    ) where exists (select 1 from public.sebot_da_inviare())
  $f$, v_url || '/functions/v1/sebot', v_secret, 'Bearer ' || v_anon));
  raise notice 'Sebot: schedulazione attiva (%/functions/v1/sebot, ogni 5 minuti).', v_url;
end $$;

notify pgrst, 'reload schema';

-- Controlli utili (dall'SQL Editor):
-- select * from public.sebot_programma();                    -- i prossimi invii con l'ora
-- select * from public.sebot_invii order by at desc limit 10; -- cosa è partito e com'è andata
-- select u.email, i.dispositivo, i.creata_at, i.ultimo_invio_at, i.errori
--   from public.push_iscrizioni i join auth.users u on u.id = i.user_id order by u.email;
-- select * from net._http_response order by created desc limit 5;
