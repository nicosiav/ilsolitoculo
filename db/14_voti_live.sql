-- Voti provvisori della giornata in corso, per la simulazione.
--
-- Durante il turno l'amministratore scarica dalla pagina dei voti di
-- Fantacalcio.it l'Excel della giornata (pulsante "Scarica") e lo carica dal sito
-- (menu → "Carica i voti della giornata"), anche più volte. Il sito lo legge,
-- abbina i giocatori alle rose, calcola il fantavoto con i bonus della lega e
-- chiama import_voti_live(). Si tengono solo i giocatori in rosa e solo l'ultima
-- giornata caricata. Nessun download automatico: le condizioni d'uso di
-- Fantacalcio.it non lo permettono.
--
-- Nella simulazione (Giornata → Partite, giornata in corso) questi voti sono
-- "ufficiali" e non si cambiano; le squadre di Serie A presenti nel file hanno
-- giocato: chi è in rosa in una di quelle squadre ma non ha voto è senza voto e
-- scatta la sostituzione.
--
-- Da eseguire una volta nel SQL Editor, dopo 12_scadenze.sql. Si può rieseguire.

create table if not exists public.voti_live (
  matchday      smallint not null references public.matchdays on delete cascade,  -- giornata di Serie A
  player_id     uuid not null references public.players on delete cascade,
  nome          text not null,             -- come nel file
  club          text,
  ruolo         char(1),
  voto          numeric(4,2),              -- null = senza voto (s.v., o 6* d'ufficio)
  ufficio       boolean not null default false,  -- "6*" nel file
  gol           smallint not null default 0,     -- rigori segnati compresi
  assist        smallint not null default 0,
  amm           smallint not null default 0,
  esp           smallint not null default 0,
  gol_subiti    smallint not null default 0,
  rig_parati    smallint not null default 0,
  rig_sbagliati smallint not null default 0,
  autogol       smallint not null default 0,
  fantavoto     numeric(5,2),              -- voto + bonus/malus della lega; null = senza voto
  primary key (matchday, player_id)
);

-- una riga: la giornata caricata, il file e le squadre di Serie A che ci sono
create table if not exists public.voti_live_meta (
  matchday      smallint primary key references public.matchdays on delete cascade,
  caricati_at   timestamptz not null default now(),
  file          text,
  giornata_file smallint,                  -- la giornata scritta nel titolo del file
  squadre       text[] not null default '{}',
  righe         integer,
  caricati_da   uuid references auth.users on delete set null
);

alter table public.voti_live enable row level security;
alter table public.voti_live_meta enable row level security;
drop policy if exists voti_live_read on public.voti_live;
create policy voti_live_read on public.voti_live for select to authenticated using (true);
drop policy if exists voti_live_meta_read on public.voti_live_meta;
create policy voti_live_meta_read on public.voti_live_meta for select to authenticated using (true);
revoke all on public.voti_live, public.voti_live_meta from anon, authenticated;
grant select on public.voti_live, public.voti_live_meta to authenticated;
-- si scrive solo con import_voti_live() e svuota_voti_live()

-- p = { matchday, file, giornata, squadre: [club…], righe: [{ player_id, nome, club, ruolo, voto, ufficio,
--       gol, assist, amm, esp, gol_subiti, rig_parati, rig_sbagliati, autogol, fantavoto }] }
create or replace function public.import_voti_live(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_md smallint := (p ->> 'matchday')::smallint;
  v_n int;
  v_sq text[];
begin
  if not public.is_admin() then
    raise exception 'Solo l''amministratore può caricare i voti' using errcode = 'P0005';
  end if;
  if v_md is null or not exists (select 1 from public.matchdays where id = v_md) then
    raise exception 'Giornata di Serie A sconosciuta: %', p ->> 'matchday' using errcode = 'P0016';
  end if;
  select coalesce(array_agg(s), '{}') into v_sq
  from (select distinct trim(s) s from jsonb_array_elements_text(coalesce(p -> 'squadre', '[]'::jsonb)) s where trim(s) <> '') x;
  if cardinality(v_sq) = 0 then
    raise exception 'Nel file non ci sono partite' using errcode = 'P0006';
  end if;

  -- si tiene solo l'ultima giornata caricata
  delete from public.voti_live where true;
  delete from public.voti_live_meta where true;

  insert into public.voti_live (matchday, player_id, nome, club, ruolo, voto, ufficio, gol, assist, amm, esp,
                                gol_subiti, rig_parati, rig_sbagliati, autogol, fantavoto)
  select distinct on ((e ->> 'player_id')::uuid)
         v_md, (e ->> 'player_id')::uuid, e ->> 'nome', nullif(e ->> 'club', ''), left(nullif(e ->> 'ruolo', ''), 1),
         nullif((e ->> 'voto')::numeric, 0), coalesce((e ->> 'ufficio')::boolean, false),
         coalesce((e ->> 'gol')::numeric::smallint, 0), coalesce((e ->> 'assist')::numeric::smallint, 0),
         coalesce((e ->> 'amm')::numeric::smallint, 0), coalesce((e ->> 'esp')::numeric::smallint, 0),
         coalesce((e ->> 'gol_subiti')::numeric::smallint, 0), coalesce((e ->> 'rig_parati')::numeric::smallint, 0),
         coalesce((e ->> 'rig_sbagliati')::numeric::smallint, 0), coalesce((e ->> 'autogol')::numeric::smallint, 0),
         (e ->> 'fantavoto')::numeric
  from jsonb_array_elements(coalesce(p -> 'righe', '[]'::jsonb)) e
  where nullif(e ->> 'player_id', '') is not null
    and exists (select 1 from public.players pl where pl.id = (e ->> 'player_id')::uuid);
  get diagnostics v_n = row_count;

  insert into public.voti_live_meta (matchday, caricati_at, file, giornata_file, squadre, righe, caricati_da)
  values (v_md, now(), p ->> 'file', (p ->> 'giornata')::smallint, v_sq, v_n, auth.uid());
  return jsonb_build_object('matchday', v_md, 'righe', v_n, 'squadre', cardinality(v_sq), 'caricati_at', now());
end $$;
revoke all on function public.import_voti_live(jsonb) from public, anon;
grant execute on function public.import_voti_live(jsonb) to authenticated;

create or replace function public.svuota_voti_live() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Solo l''amministratore può togliere i voti' using errcode = 'P0005';
  end if;
  delete from public.voti_live where true;
  delete from public.voti_live_meta where true;
end $$;
revoke all on function public.svuota_voti_live() from public, anon;
grant execute on function public.svuota_voti_live() to authenticated;

notify pgrst, 'reload schema';

-- Controlli utili
-- select matchday, file, giornata_file, cardinality(squadre), righe, caricati_at from public.voti_live_meta;
-- select nome, club, voto, fantavoto from public.voti_live order by fantavoto desc nulls last limit 20;
