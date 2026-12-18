-- I voti scritti in Simula, legati all'account.
--
-- Chi simula scrive i fantavoti di chi deve ancora giocare (o «s.v.») e può togliere
-- il fattore campo di una partita. Finora restavano solo nel browser; con questa
-- tabella seguono l'account: li ritrovi su ogni dispositivo. Restano privati: ognuno
-- legge e scrive solo i suoi (row level security), nessun altro li vede.
--
-- Una riga per account e giornata di Serie A; dati = { voti: { <player_id>: numero | "sv" },
-- campo: { "<round>:<slot>": false } }, lo stesso oggetto che il sito tiene nel browser.
-- Si scrive con salva_sim_voti(); le giornate vecchie di quell'account si cancellano da sole.
--
-- Da eseguire una volta nel SQL Editor, dopo 14_voti_live.sql. Si può rieseguire.
-- Senza, il sito tiene i voti nel browser come prima.

create table if not exists public.sim_voti (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  matchday   smallint not null,             -- giornata di Serie A
  dati       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, matchday)
);

alter table public.sim_voti enable row level security;
drop policy if exists sim_voti_propri on public.sim_voti;
create policy sim_voti_propri on public.sim_voti for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.sim_voti from anon, authenticated;
grant select, insert, update, delete on public.sim_voti to authenticated;

-- Salva i voti di una giornata (tutti insieme, sostituendo quelli di prima) e cancella
-- quelli delle giornate più vecchie di due. Gira con i permessi di chi la chiama: la
-- row level security vale anche qui.
create or replace function public.salva_sim_voti(p_matchday int, p_dati jsonb) returns timestamptz
language plpgsql security invoker set search_path = public as $$
declare
  v_t timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Devi entrare con il tuo account' using errcode = 'P0005';
  end if;
  if p_matchday is null or p_matchday < 1 or p_matchday > 38 then
    raise exception 'Giornata di Serie A non valida: %', p_matchday using errcode = 'P0016';
  end if;
  if p_dati is null or jsonb_typeof(p_dati) <> 'object' or pg_column_size(p_dati) > 65536 then
    raise exception 'Voti non validi' using errcode = 'P0016';
  end if;
  insert into public.sim_voti (user_id, matchday, dati, updated_at)
  values (auth.uid(), p_matchday, jsonb_build_object('voti', coalesce(p_dati -> 'voti', '{}'::jsonb), 'campo', coalesce(p_dati -> 'campo', '{}'::jsonb)), now())
  on conflict (user_id, matchday) do update set dati = excluded.dati, updated_at = excluded.updated_at
  returning updated_at into v_t;
  delete from public.sim_voti where user_id = auth.uid() and matchday < p_matchday - 2;
  return v_t;
end $$;
revoke all on function public.salva_sim_voti(int, jsonb) from public, anon;
grant execute on function public.salva_sim_voti(int, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- Controlli utili (dall'SQL Editor, che vede tutto):
-- select u.email, s.matchday, jsonb_object_length(s.dati -> 'voti') voti, s.updated_at
--   from public.sim_voti s join auth.users u on u.id = s.user_id order by s.updated_at desc;
