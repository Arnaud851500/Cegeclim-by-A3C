-- ============================================================================
-- 20261230b_transport_contraintes_livraison.sql — Organisation du transport :
-- contraintes de livraison par client (téléphone, horaires, accès, codes…).
--   1. table transport_contraintes, gérée dans l'onglet « Contraintes de livraison » ;
--   2. rapprochement avec le n° de client BLG : nom, code postal, téléphone et rue,
--      comparés à la fiche client ET à ses adresses de livraison (réf. XX0000-1234-liv) ;
--      un doute n'est jamais appliqué : la ligne reste « à vérifier » avec ses candidats ;
--   3. import d'un fichier Excel lu par l'écran ;
--   4. recherche d'un client pour le choix manuel.
-- Les données du fichier (téléphones, codes d'accès) ne sont pas dans ce dépôt.
-- ============================================================================

create or replace function interne.transport_norm(p text)
returns text language sql immutable parallel safe set search_path to 'pg_catalog' as $$
  select trim(regexp_replace(translate(upper(coalesce(p, '')), 'ÀÁÂÄÃÇÈÉÊËÌÍÎÏÑÒÓÔÖÕÙÚÛÜŸ’''', 'AAAAACEEEEIIIINOOOOOUUUUY'), '[^A-Z0-9]+', ' ', 'g'));
$$;

-- Nom de société comparable : sans forme juridique ni « dépôt », mots triés ou non.
create or replace function interne.transport_norm_nom(p text, p_trie boolean default false)
returns text language plpgsql immutable parallel safe set search_path to 'pg_catalog' as $$
declare
  v text := ' ' || interne.transport_norm(replace(p, '.', '')) || ' ';
begin
  v := regexp_replace(replace(v, ' NE PAS UTILISE', ' '), ' (?:DEPOT[0-9]*|SARL|SASU?|EURL|EIRL|EI|SA|SCOP|ETS|ETABLISSEMENTS?|STE|SOCIETE|ENT|ENTREPRISE|LIVRAISON|PRINCIPALE|SIEGE|ET)(?= )', '', 'g');
  if p_trie then return array_to_string(array(select m from unnest(string_to_array(trim(v), ' ')) m order by m), ''); end if;
  return replace(v, ' ', '');
end;
$$;

-- Téléphones d'un texte, sur 9 chiffres (06 12…, +33 6 12…).
create or replace function interne.transport_tels(p text)
returns text[] language sql immutable parallel safe set search_path to 'pg_catalog' as $$
  select coalesce(array_agg(distinct right(regexp_replace(m[1], '\D', '', 'g'), 9)), '{}')
  from regexp_matches(coalesce(p, ''), '((?:\+33[ .]*(?:\(0\))?[ .]*|0)[1-9](?:[ .-]?[0-9]{2}){4})', 'g') m;
$$;

create or replace function interne.transport_cle_lieu(p_lieu text, p_adresse text, p_cp text)
returns text language sql immutable parallel safe set search_path to 'pg_catalog' as $$
  select replace(interne.transport_norm(p_lieu), ' ', '') || '|' || replace(interne.transport_norm(p_adresse), ' ', '') || '|' || coalesce(trim(p_cp), '');
$$;

-- 1. Table ---------------------------------------------------------------------
create table if not exists public.transport_contraintes (
  id bigint generated always as identity primary key,
  cle text not null unique,                 -- lieu + adresse + CP normalisés (posée par le trigger)
  lieu text not null,
  adresse text,
  code_postal text,
  ville text,
  info text not null,                       -- téléphone et consignes, repris dans la consigne de livraison du BL
  numero_client text,                       -- référence client BLG
  client_nom text,
  rapprochement text not null default 'aucun' check (rapprochement in ('auto', 'manuel', 'a_verifier', 'aucun')),
  candidats jsonb not null default '[]'::jsonb,
  actif boolean not null default true,
  source text not null default 'ecran',
  cree_le timestamptz not null default now(),
  maj_par text,
  maj_le timestamptz not null default now()
);
create index if not exists transport_contraintes_client_idx on public.transport_contraintes (numero_client);
comment on table public.transport_contraintes is 'Contraintes de livraison par client et par lieu, ajoutées à la consigne des BL (Organisation du transport).';

create or replace function interne.transport_contraintes_avant()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  new.lieu := trim(new.lieu);
  new.info := trim(regexp_replace(new.info, '\s+', ' ', 'g'));
  new.numero_client := nullif(upper(trim(new.numero_client)), '');
  if new.lieu = '' or new.info = '' then raise exception 'Le lieu et l''info de livraison sont obligatoires'; end if;
  new.cle := interne.transport_cle_lieu(new.lieu, new.adresse, new.code_postal);
  new.maj_par := coalesce(auth.jwt() ->> 'email', new.maj_par);
  new.maj_le := now();
  return new;
end;
$$;
revoke all on function interne.transport_contraintes_avant() from public, anon, authenticated;
drop trigger if exists transport_contraintes_avant on public.transport_contraintes;
create trigger transport_contraintes_avant before insert or update on public.transport_contraintes
  for each row execute function interne.transport_contraintes_avant();

alter table public.transport_contraintes enable row level security;
drop policy if exists transport_contraintes_all on public.transport_contraintes;
create policy transport_contraintes_all on public.transport_contraintes
  for all to authenticated using (public.transport_peut_organiser()) with check (public.transport_peut_organiser());
revoke all on public.transport_contraintes from anon;
grant select, insert, update, delete on public.transport_contraintes to authenticated;

-- 2. Rapprochement ---------------------------------------------------------------
-- Ne touche ni aux lignes déjà rapprochées, ni aux choix faits à la main.
create or replace function interne.transport_contraintes_rapprocher()
returns void
language plpgsql security definer
set search_path to 'public', 'blg', 'extensions'
set row_security to 'off'
as $$
begin
  with cli as materialized (
    select p.id, p.reference numero, coalesce(p.company_name, trim(concat_ws(' ', p.first_name, p.last_name))) nom,
           p.address ->> 'locality' ville
    from blg.partner_base_partner p
    where p.type = 'company' and p.reference ~ '^[A-Z]{1,3}[0-9]{3,}[A-Z]?$' and p.reference !~ '^(Z|DIV|T[0-9])' -- ni fournisseurs, ni comptoirs divers, ni prospects
  ),
  fiches as materialized (
    select row_number() over () n, c.numero, interne.transport_norm_nom(p.company_name) nom, interne.transport_norm_nom(p.company_name, true) nom_trie,
           coalesce(p.address ->> 'zipCode', '') cp,
           interne.transport_tels(concat_ws(' | ', p.phone, p.address ->> 'formatted', p.address_additional)) tels,
           interne.transport_norm(coalesce(p.address ->> 'formatted', p.address ->> 'route')) rue
    from blg.partner_base_partner p
    join cli c on c.numero = split_part(p.reference, '-', 1)
    where p.type = 'company'
  ),
  k as materialized (
    select t.id, interne.transport_norm_nom(t.lieu) nom, interne.transport_norm_nom(t.lieu, true) nom_trie,
           coalesce(trim(t.code_postal), '') cp, interne.transport_tels(t.info) tels, interne.transport_norm(t.adresse) rue
    from public.transport_contraintes t
    where t.rapprochement in ('aucun', 'a_verifier')
  ),
  paires as (
    select k.id, f.n from k join fiches f on f.cp = k.cp and k.cp <> ''
    union
    select k.id, f.n from k join fiches f on left(f.nom, 5) = left(k.nom, 5) and k.nom <> ''
    union
    select k.id, f.n from (select id, unnest(tels) tel from k) k
      join (select n, unnest(tels) tel from fiches) f on f.tel = k.tel
  ),
  notes as (
    select k.id, f.numero,
      max(case
        when f.nom = '' or k.nom = '' then 0
        when f.nom = k.nom or f.nom_trie = k.nom_trie then 1
        else greatest(
          1 - extensions.levenshtein(left(f.nom, 100), left(k.nom, 100))::numeric / greatest(length(left(f.nom, 100)), length(left(k.nom, 100))),
          1 - extensions.levenshtein(left(f.nom_trie, 100), left(k.nom_trie, 100))::numeric / greatest(length(left(f.nom_trie, 100)), length(left(k.nom_trie, 100))),
          case when least(length(f.nom), length(k.nom)) >= 4 and (strpos(f.nom, k.nom) > 0 or strpos(k.nom, f.nom) > 0) then 0.8 else 0 end)
      end) s_nom,
      bool_or(f.cp = k.cp and k.cp <> '') m_cp,
      bool_or(f.tels && k.tels) m_tel,
      -- Même numéro et au moins un mot significatif de la rue en commun, dans le même code postal.
      bool_or(f.cp = k.cp and k.cp <> '' and substring(f.rue from '[0-9]+') = substring(k.rue from '[0-9]+')
        and exists (select 1 from regexp_split_to_table(k.rue, ' ') m
                    where length(m) >= 4 and m !~ '^(ROUTE|AVENUE|CHEMIN|IMPASSE|ALLEE|ZONE|LIEU|PLACE|BOULEVARD|[0-9]+)$'
                      and m = any (string_to_array(f.rue, ' ')))) m_rue
    from paires p join k on k.id = p.id join fiches f on f.n = p.n
    group by k.id, f.numero
  ),
  scores as (
    select n.*, round(60 * s_nom + 15 * m_cp::int + 20 * m_tel::int + 20 * m_rue::int) score,
      -- Un nom identique suffit s'il est seul (l'écart de score avec le suivant est vérifié plus bas).
      ((s_nom = 1) or (s_nom >= 0.85 and (m_cp or m_tel or m_rue)) or (s_nom >= 0.5 and m_tel and m_rue) or (s_nom >= 0.75 and m_tel and m_cp)) fort
    from notes n
    where s_nom >= 0.6 or m_tel or m_rue
  ),
  rang as (
    select s.*, row_number() over (partition by id order by fort desc, score desc, numero) r,
      lead(case when fort then score end) over (partition by id order by fort desc, score desc, numero) suivant
    from scores s
    where score >= 45
  ),
  choix as (
    select r.id,
      max(r.numero) filter (where r.r = 1 and r.fort and (r.suivant is null or r.score - r.suivant >= 10)) numero,
      jsonb_agg(jsonb_build_object('numero', r.numero, 'nom', c.nom, 'ville', c.ville, 'score', r.score,
        'motifs', array_remove(array[case when r.s_nom = 1 then 'même nom' when r.s_nom >= 0.6 then 'nom proche' end, case when r.m_cp then 'même code postal' end,
                                     case when r.m_tel then 'même téléphone' end, case when r.m_rue then 'même rue' end], null)) order by r.r) filter (where r.r <= 4) candidats
    from rang r join cli c on c.numero = r.numero
    group by r.id
  )
  update public.transport_contraintes t set
    numero_client = x.numero,
    client_nom = (select c.nom from cli c where c.numero = x.numero limit 1),
    rapprochement = case when x.numero is not null then 'auto' when x.candidats is not null then 'a_verifier' else 'aucun' end,
    candidats = coalesce(x.candidats, '[]'::jsonb)
  from (select k.id, choix.numero, choix.candidats from k left join choix on choix.id = k.id) x
  where t.id = x.id;
end;
$$;
revoke all on function interne.transport_contraintes_rapprocher() from public, anon, authenticated;

create or replace function public.transport_contraintes_rapprocher()
returns jsonb
language plpgsql security definer
set search_path to 'public'
set statement_timeout to '60s'
as $$
begin
  if not public.transport_peut_organiser() then raise exception 'Accès réservé à l''organisation du transport'; end if;
  perform interne.transport_contraintes_rapprocher();
  return (select jsonb_object_agg(rapprochement, n) from (select rapprochement, count(*) n from public.transport_contraintes group by 1) x);
end;
$$;
revoke all on function public.transport_contraintes_rapprocher() from public, anon;
grant execute on function public.transport_contraintes_rapprocher() to authenticated;

-- 3. Import ------------------------------------------------------------------------
-- Même lieu + même adresse = même ligne. Une info déjà en base n'est remplacée que si
-- p_remplacer ; le client rapproché, l'état actif et les lignes absentes du fichier ne changent pas.
create or replace function interne.transport_contraintes_importer(p_lignes jsonb, p_remplacer boolean)
returns jsonb
language plpgsql security definer
set search_path to 'public'
as $$
declare
  v_lues integer; v_retenues integer; v_nouvelles integer; v_modifiees integer; v_differentes integer;
begin
  select count(*) into v_lues from jsonb_array_elements(p_lignes);
  create temp table if not exists tmp_contraintes (cle text, lieu text, adresse text, code_postal text, ville text, info text) on commit drop;
  truncate tmp_contraintes;
  insert into tmp_contraintes
  select cle, min(lieu), min(adresse), min(code_postal), min(ville), string_agg(distinct info, ' / ')
  from (
    select interne.transport_cle_lieu(x ->> 'lieu', x ->> 'adresse', x ->> 'code_postal') cle, trim(x ->> 'lieu') lieu, nullif(trim(x ->> 'adresse'), '') adresse,
      nullif(trim(x ->> 'code_postal'), '') code_postal, nullif(trim(x ->> 'ville'), '') ville, trim(regexp_replace(x ->> 'info', '\s+', ' ', 'g')) info
    from jsonb_array_elements(p_lignes) x
  ) l
  where coalesce(lieu, '') <> '' and coalesce(info, '') <> ''
  group by cle;
  get diagnostics v_retenues = row_count;

  select count(*) into v_differentes from tmp_contraintes n join public.transport_contraintes t on t.cle = n.cle where t.info <> n.info;
  if coalesce(p_remplacer, false) then
    update public.transport_contraintes t set info = n.info from tmp_contraintes n where t.cle = n.cle and t.info <> n.info;
    v_modifiees := v_differentes;
  else
    v_modifiees := 0;
  end if;
  insert into public.transport_contraintes (cle, lieu, adresse, code_postal, ville, info, source)
  select cle, lieu, adresse, code_postal, ville, info, 'fichier' from tmp_contraintes
  on conflict (cle) do nothing;
  get diagnostics v_nouvelles = row_count;
  perform interne.transport_contraintes_rapprocher();
  return jsonb_build_object('lues', v_lues, 'retenues', v_retenues, 'nouvelles', v_nouvelles, 'modifiees', v_modifiees,
    'conservees', v_differentes - v_modifiees);
end;
$$;
revoke all on function interne.transport_contraintes_importer(jsonb, boolean) from public, anon, authenticated;

create or replace function public.transport_contraintes_importer(p_lignes jsonb, p_remplacer boolean default false)
returns jsonb
language plpgsql security definer
set search_path to 'public'
set statement_timeout to '60s'
as $$
begin
  if not public.transport_peut_organiser() then raise exception 'Accès réservé à l''organisation du transport'; end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) > 5000 then raise exception 'Fichier illisible ou trop long (5 000 lignes au maximum)'; end if;
  return interne.transport_contraintes_importer(p_lignes, p_remplacer);
end;
$$;
revoke all on function public.transport_contraintes_importer(jsonb, boolean) from public, anon;
grant execute on function public.transport_contraintes_importer(jsonb, boolean) to authenticated;

-- 4. Recherche d'un client -------------------------------------------------------------
create or replace function public.transport_clients_chercher(p_recherche text)
returns table (numero text, nom text, ville text)
language plpgsql stable security definer
set search_path to 'public', 'blg'
set row_security to 'off'
as $$
declare
  v text := '%' || replace(interne.transport_norm(p_recherche), ' ', '%') || '%';
begin
  if not public.transport_peut_organiser() then raise exception 'Accès réservé à l''organisation du transport'; end if;
  if length(v) < 4 then return; end if;
  return query
  select p.reference, p.company_name, p.address ->> 'locality'
  from blg.partner_base_partner p
  where p.type = 'company' and p.reference ~ '^[A-Z]{1,3}[0-9]{3,}[A-Z]?$' and p.reference !~ '^(Z|DIV|T[0-9])'
    and interne.transport_norm(concat_ws(' ', p.reference, p.company_name, p.address ->> 'locality')) like v
  order by p.reference = upper(trim(p_recherche)) desc, p.company_name
  limit 20;
end;
$$;
revoke all on function public.transport_clients_chercher(text) from public, anon;
grant execute on function public.transport_clients_chercher(text) to authenticated;
