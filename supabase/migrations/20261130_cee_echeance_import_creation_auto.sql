-- Financement CEE (30/11/2026, demandé par Arnaud)
--
-- 1. Échéance de paiement exceptionnelle lue dans le corps de la facture
--    CEGECLIM rattachée au dossier : ligne article PAIEMENTEXCEPT
--    « Paiement exceptionnel +30 jours 301126 » → 30/11/2026. Elle prime sur
--    l'échéance calculée (J+30, J+60 offre premium). cee_sync_sage l'applique
--    après le report des pièces SAGE ; cee_maj_echeance est aussi appelée par
--    l'import Notion.
-- 2. Import d'une liste de dossiers (export CSV Notion) avec purge préalable
--    optionnelle des dossiers en base : cee_import_dossiers.
-- 3. Création automatique d'un dossier au contrôle d'un devis ou d'une note de
--    dimensionnement quand la clé « client final + pro » n'existe dans aucun
--    dossier non clôturé : cee_dossier_depuis_piece.

-- ---------------------------------------------------------------------------
-- 0. Colonnes, registre
-- ---------------------------------------------------------------------------

alter table public.cee_dossiers
  add column if not exists date_echeance_source text,
  add column if not exists date_echeance_libelle text,
  add column if not exists origine_creation text;

comment on column public.cee_dossiers.date_echeance_source is 'paiement_exceptionnel (ligne PAIEMENTEXCEPT de la facture) | calcul (J+30 / J+60 premium) | import';
comment on column public.cee_dossiers.origine_creation is 'saisie | import_notion | controle_devis | controle_note_dimensionnement';

-- Le nom du pro est lu aussi sur la note de dimensionnement (clé client final + pro)
update public.cee_champs set sources = array(select distinct unnest(sources || array['note_dimensionnement']))
 where code in ('pro_raison_sociale', 'pro_siret') and not ('note_dimensionnement' = any (sources));

-- Valeurs rencontrées dans le suivi Notion
update public.cee_champs set options = array(select distinct unnest(options || array['Entre 2 et 15 ans'])) where code = 'age_logement';
update public.cee_champs set options = array(select distinct unnest(options || array['Offre admin'])) where code = 'offre_aides';
update public.cee_champs set options = array(select distinct unnest(options || array['Radiateurs moyenne température', 'Plafond chauffant'])) where code = 'emetteurs';
update public.cee_champs set options = array(select distinct unnest(options || array['Pas de remplacement'])) where code = 'systeme_chauffage_initial';
update public.cee_champs set options = array(select distinct unnest(options || array['Chauffage seul'])) where code = 'usage_pac';

-- ---------------------------------------------------------------------------
-- 1. Écriture des caractéristiques sans contrôle d'accès (appelée par les
--    fonctions ci-dessous, qui font leur propre contrôle)
-- ---------------------------------------------------------------------------

-- Appel légitime : utilisateur du Financement, ou SQL direct / service (pas de JWT utilisateur)
create or replace function public.cee_appel_autorise()
returns boolean
language sql
stable
set search_path to 'public'
as $function$
  select coalesce(auth.jwt() ->> 'role', '') not in ('authenticated', 'anon') or public.peut_acceder_financement();
$function$;

create or replace function public.cee_maj_champs_interne(p_dossier uuid, p_valeurs jsonb, p_source text, p_controle uuid default null, p_ecraser boolean default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  k text; v text; c record; v_ecraser boolean; v_pgtype text; v_cast text; v_nb integer := 0; v_ignores text[] := '{}';
  v_email text := coalesce(auth.jwt() ->> 'email', current_user);
begin
  if not public.cee_appel_autorise() then raise exception 'Accès non autorisé'; end if;
  if p_valeurs is null or jsonb_typeof(p_valeurs) <> 'object' then return jsonb_build_object('maj', 0); end if;
  v_ecraser := coalesce(p_ecraser, p_source in ('saisie', 'sage'));

  for k, v in select key, case when jsonb_typeof(value) = 'null' then null else value #>> '{}' end from jsonb_each(p_valeurs) loop
    select * into c from public.cee_champs where code = k;
    if not found then v_ignores := v_ignores || k; continue; end if;
    v := nullif(btrim(coalesce(v, '')), '');

    if v is null then
      delete from public.cee_dossier_valeurs where dossier_id = p_dossier and champ_code = k and source = p_source;
      if p_source = 'saisie' and v_ecraser then
        execute format('update public.cee_dossiers set %I = null, modifie_par = $2 where id = $1', k) using p_dossier, v_email;
      end if;
      continue;
    end if;

    insert into public.cee_dossier_valeurs (dossier_id, champ_code, source, valeur, controle_id, releve_le, releve_par)
    values (p_dossier, k, p_source, v, p_controle, now(), v_email)
    on conflict (dossier_id, champ_code, source) do update
      set valeur = excluded.valeur, controle_id = excluded.controle_id, releve_le = now(), releve_par = excluded.releve_par;

    v_pgtype := case c.type when 'number' then 'numeric' when 'integer' then 'integer' when 'date' then 'date' when 'bool' then 'boolean' else 'text' end;
    v_cast := case c.type
      when 'number' then public.cee_to_numeric(v)::text
      when 'integer' then round(public.cee_to_numeric(v))::text
      when 'date' then public.cee_to_date(v)::text
      when 'bool' then public.cee_to_bool(v)::text
      else v end;
    if v_cast is null then v_ignores := v_ignores || k; continue; end if;

    if v_ecraser then
      execute format('update public.cee_dossiers set %1$I = $2::%2$s, modifie_par = $3 where id = $1', k, v_pgtype) using p_dossier, v_cast, v_email;
    else
      execute format('update public.cee_dossiers set %1$I = coalesce(%1$I, $2::%2$s) where id = $1', k, v_pgtype) using p_dossier, v_cast;
    end if;
    v_nb := v_nb + 1;
  end loop;

  return jsonb_build_object('maj', v_nb, 'ignores', to_jsonb(v_ignores));
end $function$;


create or replace function public.cee_maj_champs(p_dossier uuid, p_valeurs jsonb, p_source text, p_controle uuid default null, p_ecraser boolean default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
begin
  if not public.peut_acceder_financement() then raise exception 'Accès non autorisé'; end if;
  return public.cee_maj_champs_interne(p_dossier, p_valeurs, p_source, p_controle, p_ecraser);
end $function$;

-- ---------------------------------------------------------------------------
-- 2. Échéance de paiement exceptionnelle
-- ---------------------------------------------------------------------------

-- Date en fin de désignation : JJMMAA (301126) ou JJ/MM/AA(AA)
create or replace function public.cee_date_designation(p text)
returns date
language plpgsql
immutable
set search_path to 'public'
as $function$
declare m text[];
begin
  if p is null then return null; end if;
  m := regexp_match(p, '(\d{2})[/.\-]?(\d{2})[/.\-]?(\d{2}|\d{4})\s*$');
  if m is null then return null; end if;
  return make_date(case when length(m[3]) = 2 then 2000 + m[3]::int else m[3]::int end, m[2]::int, m[1]::int);
exception when others then return null;
end $function$;

create or replace function public.cee_maj_echeance(p_dossier uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
set row_security to 'off'
as $function$
declare
  d record; v_fact text[]; r record; v_d date; v_best date; v_lib text; v_illisible text;
begin
  if not public.cee_appel_autorise() then raise exception 'Accès non autorisé'; end if;
  select id, numero_facture_cegeclim, date_echeance_source into d from public.cee_dossiers where id = p_dossier;
  if not found then return jsonb_build_object('ok', false, 'message', 'Dossier introuvable'); end if;

  v_fact := array(select distinct m[1] from regexp_matches(upper(coalesce(d.numero_facture_cegeclim, '')), '(FA\d{5,})', 'g') m);
  if coalesce(cardinality(v_fact), 0) = 0 then
    return jsonb_build_object('ok', false, 'message', 'Pas de facture CEGECLIM rattachée');
  end if;

  for r in
    select distinct fl.numero_piece, fl.designation, fl.date_facture
      from public.facture_lignes fl
     where fl.numero_piece = any (v_fact)
       and (upper(coalesce(fl.reference_article, '')) like 'PAIEMENTEXCEPT%' or fl.designation ilike 'paiement exceptionnel%')
  loop
    v_d := public.cee_date_designation(r.designation);
    -- Une échéance antérieure à la date de facture est une saisie erronée : non retenue
    if v_d is null or (r.date_facture is not null and v_d < r.date_facture) then
      v_illisible := r.numero_piece || ' : « ' || r.designation || ' »';
      continue;
    end if;
    if v_best is null or v_d > v_best then
      v_best := v_d;
      v_lib := r.numero_piece || ' : ' || r.designation;
    end if;
  end loop;

  if v_best is null then
    if v_illisible is not null then
      update public.cee_dossiers set date_echeance_libelle = 'Échéance exceptionnelle illisible ou antérieure à la facture — ' || v_illisible where id = p_dossier;
    end if;
    return jsonb_build_object('ok', false, 'message', coalesce('Échéance exceptionnelle non exploitable : ' || v_illisible, 'Pas de paiement exceptionnel sur la facture'));
  end if;

  perform public.cee_maj_champs_interne(p_dossier, jsonb_build_object('date_echeance_facture', v_best::text), 'sage', null, true);
  update public.cee_dossiers set date_echeance_source = 'paiement_exceptionnel', date_echeance_libelle = v_lib where id = p_dossier;
  return jsonb_build_object('ok', true, 'echeance', v_best, 'libelle', v_lib);
end $function$;

grant execute on function public.cee_maj_echeance(uuid) to authenticated;

-- Synchronisation SAGE : identique au 16/10/2026, plus l'échéance exceptionnelle
create or replace function public.cee_sync_sage(p_dossier uuid, p_cle text default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  d record; v_par jsonb; p jsonb; v_trouve jsonb; v_cle text; v_val jsonb := '{}'; v_depuis date;
  v_fac_date date; v_premium boolean; v_mode text; v_conf numeric;
  v_tokens text[]; v_nom_norm text; v_date_ref date; v_cands jsonb; v_nb int; v_top numeric; v_second numeric;
  v_ech jsonb;
begin
  if not public.peut_acceder_financement() then raise exception 'Accès non autorisé'; end if;
  select * into d from public.cee_dossiers where id = p_dossier;
  if not found then raise exception 'Dossier introuvable'; end if;
  if coalesce(d.numero_tiers, '') = '' then
    return jsonb_build_object('ok', false, 'message', 'N° pro CEGECLIM (code client SAGE) non renseigné.');
  end if;

  v_date_ref := coalesce(d.date_devis, d.date_visite_prealable, d.cree_le::date);
  v_depuis := least(v_date_ref, d.cree_le::date) - 365;
  v_par := public.get_cee_client_parcours(d.numero_tiers, v_depuis);

  if nullif(btrim(coalesce(p_cle, '')), '') is not null then
    select x into v_trouve from jsonb_array_elements(coalesce(v_par -> 'parcours', '[]')) x where x ->> 'cle' = p_cle limit 1;
    if v_trouve is null then
      return jsonb_build_object('ok', false, 'message', 'Parcours SAGE introuvable pour ce client.');
    end if;
    v_mode := 'manuel'; v_conf := 1;

  elsif coalesce(d.numero_devis, '') <> '' or coalesce(d.numero_commande, '') <> '' then
    v_cle := upper(regexp_replace(coalesce(d.numero_devis, ''), '\s', '', 'g'));
    for p in select * from jsonb_array_elements(coalesce(v_par -> 'parcours', '[]')) loop
      if (v_cle <> '' and exists (select 1 from jsonb_array_elements(p -> 'devis') x where upper(regexp_replace(x ->> 'piece', '\s', '', 'g')) = v_cle))
         or (coalesce(d.numero_commande, '') <> '' and exists (select 1 from jsonb_array_elements(p -> 'cdc') x
               where upper(x ->> 'piece') = any (select upper(btrim(s)) from regexp_split_to_table(d.numero_commande, ',') s))) then
        v_trouve := p; exit;
      end if;
    end loop;
    if v_trouve is null then
      update public.cee_dossiers set sage_synchro_le = now() where id = p_dossier;
      -- La facture peut être connue sans parcours retrouvé (import) : échéance quand même
      v_ech := public.cee_maj_echeance(p_dossier);
      return jsonb_build_object('ok', false, 'message', 'Aucun parcours SAGE ne contient ce devis / cette commande pour ce client.', 'echeance', v_ech);
    end if;
    v_mode := coalesce(d.appairage_mode, 'manuel'); v_conf := coalesce(d.appairage_confiance, 1);

  else
    v_tokens := array(
      select upper(t) from unnest(public.cee_tokens(concat_ws(' ', d.beneficiaire_nom, d.chantier_nom))) t
      where t !~ '^[0-9]+$' and length(t) >= 4);
    v_nom_norm := coalesce(public.cee_ref_norm(concat_ws(' ', d.beneficiaire_nom, d.chantier_nom)), '');

    with c as (
      select x as parcours,
             public.cee_ref_norm(x ->> 'reference') as rn,
             (x ->> 'date_debut')::date as d0
      from jsonb_array_elements(coalesce(v_par -> 'parcours', '[]')) x
    ), s as (
      select c.*,
        case
          when c.rn = any (v_tokens) then 0.9
          when exists (select 1 from unnest(v_tokens) t where position(t in c.rn) > 0) then 0.75
          when length(c.rn) >= 4 and position(c.rn in v_nom_norm) > 0 then 0.75
          else 0 end
        + case when coalesce((c.parcours ->> 'cee_premium')::boolean, false) or coalesce((c.parcours ->> 'ro')::boolean, false) then 0.05 else 0 end
        as score
      from c
      where c.rn is not null and not public.cee_ref_generique(c.rn)
        and (c.d0 is null or c.d0 between v_date_ref - 180 and v_date_ref + 180)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'cle', s.parcours ->> 'cle',
             'reference', s.parcours ->> 'reference',
             'date_debut', s.parcours ->> 'date_debut',
             'date_fin', s.parcours ->> 'date_fin',
             'etape', s.parcours ->> 'etape',
             'ro', s.parcours -> 'ro',
             'cee_premium', s.parcours -> 'cee_premium',
             'devis', (select string_agg(e ->> 'piece', ', ') from jsonb_array_elements(s.parcours -> 'devis') e),
             'cdc', (select string_agg(e ->> 'piece', ', ') from jsonb_array_elements(s.parcours -> 'cdc') e),
             'bl', (select string_agg(e ->> 'piece', ', ') from jsonb_array_elements(s.parcours -> 'bl') e),
             'factures', (select string_agg(e ->> 'piece', ', ') from jsonb_array_elements(s.parcours -> 'factures') e),
             'ht', coalesce(
                (select sum((e ->> 'ht')::numeric) from jsonb_array_elements(s.parcours -> 'factures') e),
                (select sum((e ->> 'ht')::numeric) from jsonb_array_elements(s.parcours -> 'devis') e)),
             'score', s.score
           ) order by s.score desc, abs(coalesce(s.d0, v_date_ref) - v_date_ref)), '[]'::jsonb),
           count(*)
      into v_cands, v_nb
    from s where s.score >= 0.7;

    update public.cee_dossiers set sage_synchro_le = now() where id = p_dossier;

    if v_nb = 0 then
      v_ech := public.cee_maj_echeance(p_dossier);
      return jsonb_build_object('ok', false, 'candidats', '[]'::jsonb, 'echeance', v_ech,
        'message', 'Aucun parcours SAGE de ce client ne correspond au nom du bénéficiaire ou du chantier. Renseignez le n° de devis ou de commande CEGECLIM.');
    end if;

    v_top := (v_cands -> 0 ->> 'score')::numeric;
    v_second := (v_cands -> 1 ->> 'score')::numeric;
    if v_nb > 1 and v_second >= v_top then
      return jsonb_build_object('ok', false, 'candidats', v_cands,
        'message', v_nb || ' parcours SAGE possibles pour ce dossier : choisissez le bon.');
    end if;

    select x into v_trouve from jsonb_array_elements(coalesce(v_par -> 'parcours', '[]')) x
     where x ->> 'cle' = v_cands -> 0 ->> 'cle' limit 1;
    v_mode := 'auto'; v_conf := least(v_top, 1);
  end if;

  v_premium := coalesce((v_trouve ->> 'cee_premium')::boolean, false);
  v_val := jsonb_build_object('mention_cee_sage', v_premium::text);
  if jsonb_array_length(coalesce(v_trouve -> 'devis', '[]')) > 0 then
    v_val := v_val || jsonb_build_object('numero_devis', (select string_agg(x ->> 'piece', ', ' order by x ->> 'date') from jsonb_array_elements(v_trouve -> 'devis') x));
  end if;
  if jsonb_array_length(coalesce(v_trouve -> 'cdc', '[]')) > 0 then
    v_val := v_val || jsonb_build_object('numero_commande', (select string_agg(x ->> 'piece', ', ' order by x ->> 'date') from jsonb_array_elements(v_trouve -> 'cdc') x));
  end if;
  if jsonb_array_length(coalesce(v_trouve -> 'bl', '[]')) > 0 then
    v_val := v_val || jsonb_build_object(
      'numero_bl', (select string_agg(x ->> 'piece', ', ' order by x ->> 'date') from jsonb_array_elements(v_trouve -> 'bl') x),
      'date_livraison_cegeclim', (select min(x ->> 'date') from jsonb_array_elements(v_trouve -> 'bl') x));
  end if;
  if jsonb_array_length(coalesce(v_trouve -> 'factures', '[]')) > 0 then
    select min((x ->> 'date')::date) into v_fac_date from jsonb_array_elements(v_trouve -> 'factures') x;
    v_val := v_val || jsonb_build_object(
      'numero_facture_cegeclim', (select string_agg(x ->> 'piece', ', ' order by x ->> 'date') from jsonb_array_elements(v_trouve -> 'factures') x),
      'date_emission_facture', v_fac_date::text,
      'date_echeance_facture', (v_fac_date + case when v_premium or coalesce(d.offre_aides ilike '%premium%', false) then 60 else 30 end)::text);
  end if;

  perform public.cee_maj_champs(p_dossier, v_val, 'sage', null, true);
  update public.cee_dossiers
     set sage_synchro_le = now(), appairage_mode = v_mode, appairage_confiance = v_conf,
         date_echeance_source = case when v_val ? 'date_echeance_facture' then 'calcul' else date_echeance_source end,
         date_echeance_libelle = case when v_val ? 'date_echeance_facture' then null else date_echeance_libelle end
   where id = p_dossier;

  -- L'échéance exceptionnelle portée par la facture prime sur le calcul
  v_ech := public.cee_maj_echeance(p_dossier);

  return jsonb_build_object('ok', true, 'mode', v_mode, 'confiance', v_conf,
    'valeurs', v_val, 'parcours', v_trouve -> 'reference', 'cle', v_trouve ->> 'cle', 'echeance', v_ech);
end $function$;

-- ---------------------------------------------------------------------------
-- 3. Rapprochement sur les noms (client final, pro)
-- ---------------------------------------------------------------------------

create or replace function public.cee_nom_jetons(p text, p_pro boolean default false)
returns text[]
language sql
immutable
set search_path to 'public'
as $function$
  select coalesce(array_agg(distinct t), '{}')
    from regexp_split_to_table(
           translate(lower(coalesce(p, '')), 'àâäáãåéèêëíìîïóòôöõúùûüçñÿ''’', 'aaaaaaeeeeiiiiooooouuuucny  '),
           case when p_pro then '[^a-z0-9]+' else '[^a-z]+' end) t   -- client final : chiffres ignorés (« Henri1 »)
   where length(t) >= 3
     and t not in ('mme', 'mlle', 'monsieur', 'madame', 'les', 'des', 'et', 'epoux', 'famille')
     and (not p_pro or t not in ('sarl', 'sas', 'sasu', 'eurl', 'ets', 'etablissements', 'entreprise', 'societe', 'ste', 'groupe', 'the'));
$function$;

-- Noms de client final proches : 2 jetons communs, ou 1 si l'un des noms n'en a qu'un
create or replace function public.cee_noms_proches(a text, b text)
returns boolean
language sql
immutable
set search_path to 'public'
as $function$
  with x as (select public.cee_nom_jetons(a) ta, public.cee_nom_jetons(b) tb)
  select cardinality(ta) > 0 and cardinality(tb) > 0
     and (select count(*) from unnest(ta) t where t = any (tb)) >= least(2, cardinality(ta), cardinality(tb))
    from x;
$function$;

-- Pros proches : un jeton significatif commun
create or replace function public.cee_pros_proches(a text, b text)
returns boolean
language sql
immutable
set search_path to 'public'
as $function$
  select exists (select 1 from unnest(public.cee_nom_jetons(a, true)) t where t = any (public.cee_nom_jetons(b, true)));
$function$;

-- Code client SAGE du pro : SIRET, sinon intitulé parmi les clients Convention CEE
create or replace function public.cee_trouver_pro(p_nom text, p_siret text)
returns text
language plpgsql
stable
security definer
set search_path to 'public'
set row_security to 'off'
as $function$
declare v_siret text := regexp_replace(coalesce(p_siret, ''), '\D', '', 'g'); v_num text; v_nb int;
begin
  if length(v_siret) >= 9 then
    select min(ct_num), count(distinct ct_num) into v_num, v_nb from sage.tiers_complet
     where left(regexp_replace(coalesce(ct_siret, ''), '\D', '', 'g'), length(v_siret)) = v_siret;
    if v_nb = 1 then return v_num; end if;
  end if;
  if coalesce(btrim(p_nom), '') = '' then return null; end if;
  select min(ct_num), count(distinct ct_num) into v_num, v_nb from sage.tiers_complet
   where upper(coalesce(convention_cee, '')) = 'OUI' and public.cee_pros_proches(ct_intitule, p_nom);
  if v_nb = 1 then return v_num; end if;
  -- Repli : pro déjà connu dans un dossier
  select min(numero_tiers), count(distinct numero_tiers) into v_num, v_nb from public.cee_dossiers
   where numero_tiers is not null and public.cee_pros_proches(pro_raison_sociale, p_nom);
  if v_nb = 1 then return v_num; end if;
  return null;
end $function$;

create or replace function public.cee_prochaine_reference(p_annee int)
returns text
language sql
volatile
set search_path to 'public'
as $function$
  select 'CEE-' || p_annee || '-' || lpad((coalesce(max(substring(reference from '^CEE-\d{4}-(\d+)$')::int), 0) + 1)::text, 4, '0')
    from public.cee_dossiers where reference like 'CEE-' || p_annee || '-%';
$function$;

-- ---------------------------------------------------------------------------
-- 4. Import d'une liste de dossiers (CSV Notion préparé côté navigateur)
--    p_dossiers : [{ cree_le, statut_cee, cloture, commentaire, lien_formulaire,
--                    pro_raison_sociale, numero_tiers, beneficiaire_nom,
--                    champs: {code: valeur}, pieces: [{code, fichiers}] }]
-- ---------------------------------------------------------------------------

create or replace function public.cee_import_dossiers(p_dossiers jsonb, p_purger boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '120s'
as $function$
declare
  x jsonb; pc jsonb; v_id uuid; v_ref text; v_cree timestamptz; v_annee int; v_nb int := 0; v_supprimes int := 0;
  v_email text := coalesce(auth.jwt() ->> 'email', 'import');
  v_erreurs jsonb := '[]'; v_statut text; v_ech int := 0; v_r jsonb;
begin
  if not public.cee_appel_autorise() then raise exception 'Accès non autorisé'; end if;
  if jsonb_typeof(p_dossiers) <> 'array' then raise exception 'Liste de dossiers attendue'; end if;

  if p_purger then
    if coalesce(auth.jwt() ->> 'role', '') in ('authenticated', 'anon') and not public.todo_is_admin() then
      raise exception 'Seul un administrateur peut supprimer les dossiers en base avant import';
    end if;
    delete from public.cee_dossiers where id is not null;   -- WHERE requis par pg-safeupdate
    get diagnostics v_supprimes = row_count;
  end if;

  perform set_config('cee.commentaire', 'Import du suivi Notion', true);

  for x in select value from jsonb_array_elements(p_dossiers) loop
    begin
      v_cree := coalesce(nullif(x ->> 'cree_le', '')::timestamptz, now());
      v_annee := extract(year from v_cree)::int;
      v_ref := public.cee_prochaine_reference(v_annee);
      v_statut := coalesce(nullif(x ->> 'statut_cee', ''), 's00');
      if not exists (select 1 from public.cee_statuts where code = v_statut) then v_statut := 's00'; end if;
      perform set_config('cee.date_effet', coalesce(x ->> 'statut_depuis', ''), true);

      insert into public.cee_dossiers (reference, pro_raison_sociale, numero_tiers, chantier_nom, beneficiaire_nom,
              statut, statut_cee, etat, points_bloquants, commentaire, cloture, lien_formulaire, cree_le, cree_par, modifie_par, origine_creation)
      values (v_ref, coalesce(x ->> 'pro_raison_sociale', ''), nullif(x ->> 'numero_tiers', ''),
              coalesce(x ->> 'beneficiaire_nom', ''), nullif(x ->> 'beneficiaire_nom', ''),
              coalesce((select etape_code from public.cee_statuts where code = v_statut), nullif(x ->> 'etape', ''), 'drapo_1'),
              v_statut, 'pret', '{}', nullif(x ->> 'commentaire', ''), coalesce((x ->> 'cloture')::boolean, false),
              nullif(x ->> 'lien_formulaire', ''), v_cree, v_email, v_email, 'import_notion')
      returning id into v_id;

      perform public.cee_maj_champs_interne(v_id, coalesce(x -> 'champs', '{}'), 'saisie', null, true);
      if (x -> 'champs') ? 'date_echeance_facture' then
        update public.cee_dossiers set date_echeance_source = 'import' where id = v_id;
      end if;

      for pc in select value from jsonb_array_elements(coalesce(x -> 'pieces', '[]')) loop
        if exists (select 1 from public.cee_pieces_types where code = pc ->> 'code') then
          insert into public.cee_dossier_pieces (dossier_id, type_piece, statut, recue_le, commentaire, modifie_le, modifie_par)
          values (v_id, pc ->> 'code', 'recue', v_cree, nullif(pc ->> 'fichiers', ''), now(), v_email)
          on conflict (dossier_id, type_piece) do update set statut = 'recue', commentaire = excluded.commentaire;
        end if;
      end loop;

      -- Facture CEGECLIM connue : échéance exceptionnelle relue dans la facture
      v_r := public.cee_maj_echeance(v_id);
      if coalesce((v_r ->> 'ok')::boolean, false) then v_ech := v_ech + 1; end if;

      v_nb := v_nb + 1;
    exception when others then
      v_erreurs := v_erreurs || jsonb_build_object('beneficiaire', x ->> 'beneficiaire_nom', 'erreur', sqlerrm);
    end;
  end loop;

  perform set_config('cee.date_effet', '', true);
  perform set_config('cee.commentaire', '', true);
  return jsonb_build_object('supprimes', v_supprimes, 'crees', v_nb, 'echeances_exceptionnelles', v_ech, 'erreurs', v_erreurs);
end $function$;

grant execute on function public.cee_import_dossiers(jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Dossier d'un devis / d'une note de dimensionnement contrôlé(e)
--    Clé : client final + pro, parmi les dossiers non clôturés.
--    Retour : { id, reference, cree } | { candidats: [...] } si plusieurs
-- ---------------------------------------------------------------------------

create or replace function public.cee_dossier_depuis_piece(p_type text, p_beneficiaire text, p_valeurs jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_pro text := nullif(btrim(coalesce(p_valeurs ->> 'pro_raison_sociale', '')), '');
  v_siret text := regexp_replace(coalesce(p_valeurs ->> 'pro_siret', ''), '\D', '', 'g');
  v_benef text := nullif(btrim(coalesce(p_beneficiaire, p_valeurs ->> 'beneficiaire_nom', '')), '');
  v_cands jsonb; v_nb int; v_id uuid; v_ref text; v_tiers text; v_email text := coalesce(auth.jwt() ->> 'email', current_user);
  v_valeurs jsonb;
begin
  if not public.cee_appel_autorise() then raise exception 'Accès non autorisé'; end if;
  if p_type not in ('devis', 'note_dimensionnement') then raise exception 'Création automatique réservée aux devis et notes de dimensionnement'; end if;
  if v_benef is null then
    return jsonb_build_object('ok', false, 'message', 'Nom du client final non lu : saisissez-le avant d’enregistrer.');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'reference', d.reference, 'beneficiaire_nom', d.beneficiaire_nom,
            'pro_raison_sociale', d.pro_raison_sociale, 'statut_cee', d.statut_cee) order by d.modifie_le desc), '[]'), count(*)
    into v_cands, v_nb
    from public.cee_dossiers d
   where not d.cloture
     and (public.cee_noms_proches(d.beneficiaire_nom, v_benef) or public.cee_noms_proches(d.chantier_nom, v_benef))
     and (
       (v_pro is null and length(v_siret) < 9)
       or public.cee_pros_proches(d.pro_raison_sociale, v_pro)
       or (length(v_siret) >= 9 and left(regexp_replace(coalesce(d.pro_siret, ''), '\D', '', 'g'), length(v_siret)) = v_siret)
     );

  if v_nb = 1 then
    return jsonb_build_object('ok', true, 'cree', false, 'id', v_cands -> 0 ->> 'id', 'reference', v_cands -> 0 ->> 'reference',
                              'statut_cee', v_cands -> 0 ->> 'statut_cee');
  elsif v_nb > 1 then
    return jsonb_build_object('ok', false, 'candidats', v_cands,
      'message', v_nb || ' dossiers ouverts correspondent à ce client final et ce pro : choisissez le bon.');
  end if;

  if v_pro is null and length(v_siret) < 9 then
    return jsonb_build_object('ok', false, 'message', 'Nom du pro non lu sur la pièce : impossible de créer le dossier (clé client final + pro).');
  end if;

  v_tiers := public.cee_trouver_pro(v_pro, v_siret);
  v_ref := public.cee_prochaine_reference(extract(year from now())::int);
  perform set_config('cee.commentaire', 'Création automatique au contrôle ' || case when p_type = 'devis' then 'du devis' else 'de la note de dimensionnement' end, true);

  insert into public.cee_dossiers (reference, pro_raison_sociale, numero_tiers, chantier_nom, beneficiaire_nom, statut, statut_cee, etat,
          points_bloquants, cloture, cree_par, modifie_par, origine_creation)
  values (v_ref, coalesce(v_pro, ''), v_tiers, v_benef, v_benef, 'drapo_1', 's00', 'pret', '{}', false, v_email, v_email,
          'controle_' || p_type)
  returning id into v_id;
  perform set_config('cee.commentaire', '', true);

  -- Toutes les caractéristiques lues sur la pièce (dossier vide : elles remplissent les colonnes)
  v_valeurs := coalesce(p_valeurs, '{}') || jsonb_build_object('beneficiaire_nom', v_benef);
  perform public.cee_maj_champs_interne(v_id, v_valeurs, p_type, null, true);

  return jsonb_build_object('ok', true, 'cree', true, 'id', v_id, 'reference', v_ref, 'numero_tiers', v_tiers, 'statut_cee', 's00');
end $function$;

grant execute on function public.cee_dossier_depuis_piece(text, text, jsonb) to authenticated;
