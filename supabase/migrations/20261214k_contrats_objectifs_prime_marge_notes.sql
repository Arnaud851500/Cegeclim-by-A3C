-- ============================================================================
-- 20261214k_contrats_objectifs_prime_marge_notes.sql — Contrats d'objectifs (14/12/2026)
-- ----------------------------------------------------------------------------
-- 1) Prime « 1 % » liée à la marge dégagée facultative : obj_contrat.prime_marge
--    (vrai par défaut = contrats existants inchangés). Sans prime : avance mensuelle
--    à 0, ni commission ni régul ; la fiche garde une simulation visible de la
--    direction (avance_simulee = avance qu'aurait le contrat avec la prime).
--    save_obj_contrat ne change le réglage que si la clé « prime_marge » est
--    envoyée (le réimport du classeur normé, qui ne la connaît pas, le conserve).
-- 2) Commentaires internes « direction » : table obj_contrat_note_direction,
--    lisible et modifiable uniquement par obj_peut_modifier() (direction et
--    administrateurs) — jamais par le collaborateur, même s'il lit sa fiche.
-- Les trois RPC sont patchées par remplacement ciblé (échec si le motif manque).
-- ============================================================================

alter table public.obj_contrat add column if not exists prime_marge boolean not null default true;

create table if not exists public.obj_contrat_note_direction (
  id          uuid primary key default gen_random_uuid(),
  contrat_id  uuid not null references public.obj_contrat (id) on delete cascade,
  texte       text not null check (btrim(texte) <> ''),
  created_by  text not null default lower(btrim(coalesce(auth.jwt() ->> 'email', ''))),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists obj_contrat_note_direction_contrat_idx on public.obj_contrat_note_direction (contrat_id, created_at);

alter table public.obj_contrat_note_direction enable row level security;
drop policy if exists obj_contrat_note_direction_all on public.obj_contrat_note_direction;
create policy obj_contrat_note_direction_all on public.obj_contrat_note_direction
  for all to authenticated
  using (public.obj_peut_modifier())
  with check (public.obj_peut_modifier());
revoke all on public.obj_contrat_note_direction from anon;
grant select, insert, update, delete on public.obj_contrat_note_direction to authenticated;

do $mig$
declare
  d text;
  n text;
begin
  -- get_obj_contrat
  select pg_get_functiondef('public.get_obj_contrat(integer, text)'::regprocedure) into d;
  if position('prime_marge' in d) = 0 then
    n := regexp_replace(d,
      '''avance_mensuelle'', coalesce\(v_contrat\.avance_mensuelle_saisie,\s*round\(coalesce\(v_contrat\.marge_n1, 0\) \* v_contrat\.taux_base \* v_contrat\.taux_commission, 0\)\),',
      '''prime_marge'', v_contrat.prime_marge,
 ''avance_simulee'', coalesce(v_contrat.avance_mensuelle_saisie, round(coalesce(v_contrat.marge_n1, 0) * v_contrat.taux_base * v_contrat.taux_commission, 0)),
 ''avance_mensuelle'', case when v_contrat.prime_marge then coalesce(v_contrat.avance_mensuelle_saisie,
 round(coalesce(v_contrat.marge_n1, 0) * v_contrat.taux_base * v_contrat.taux_commission, 0)) else 0 end,');
    if n = d then raise exception 'get_obj_contrat : motif avance_mensuelle introuvable'; end if;
    execute n;
  end if;

  -- get_obj_contrats_liste
  select pg_get_functiondef('public.get_obj_contrats_liste(integer)'::regprocedure) into d;
  if position('prime_marge' in d) = 0 then
    n := regexp_replace(d,
      '''avance_mensuelle'', coalesce\(c\.avance_mensuelle_saisie, round\(coalesce\(c\.marge_n1, 0\) \* c\.taux_base \* c\.taux_commission, 0\)\),',
      '''prime_marge'', c.prime_marge,
      ''avance_mensuelle'', case when c.prime_marge then coalesce(c.avance_mensuelle_saisie, round(coalesce(c.marge_n1, 0) * c.taux_base * c.taux_commission, 0)) else 0 end,');
    if n = d then raise exception 'get_obj_contrats_liste : motif avance_mensuelle introuvable'; end if;
    execute n;
  end if;

  -- save_obj_contrat
  select pg_get_functiondef('public.save_obj_contrat(jsonb)'::regprocedure) into d;
  if position('prime_marge' in d) = 0 then
    n := replace(d, 'avance_mensuelle_saisie, perimetre_objectif,', 'avance_mensuelle_saisie, prime_marge, perimetre_objectif,');
    n := replace(n, 'nullif(p ->> ''avance_mensuelle_saisie'', '''')::numeric,', 'nullif(p ->> ''avance_mensuelle_saisie'', '''')::numeric,
 coalesce((p ->> ''prime_marge'')::boolean, true),');
    n := replace(n, 'avance_mensuelle_saisie = excluded.avance_mensuelle_saisie,', 'avance_mensuelle_saisie = excluded.avance_mensuelle_saisie,
 prime_marge = case when p ? ''prime_marge'' then excluded.prime_marge else c.prime_marge end,');
    if (length(n) - length(replace(n, 'prime_marge', ''))) / length('prime_marge') <> 6 then
      raise exception 'save_obj_contrat : motifs introuvables';
    end if;
    execute n;
  end if;
end
$mig$;
