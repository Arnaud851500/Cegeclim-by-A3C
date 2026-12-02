-- =============================================================================
-- Blocage appro lu dans SAGE à chaque import (02/12/2026, demandé par Arnaud)
-- -----------------------------------------------------------------------------
-- Constat : appro_article_blocage (interdire_commande / exclure / vie_produit /
-- uo_fms) n'avait été alimentée qu'une fois, le 22/09/2026, par l'import manuel
-- du CSV « Articles-bis_avec_cde_blocage.csv ». Le Calcul de besoin, Quand livrer,
-- le Portefeuille, la Pénurie, v_appro_delai_article, v_article_obsolete et
-- v_appro_controle_article_sage_blg lisaient donc l'état de septembre alors que
-- sage.article_bis (AR_InterdireCommande, AR_Exclure, champs libres) est rechargée
-- par l'import VPS. Ex. HUAWEI-3K-MONO : AR_InterdireCommande = 1 dans SAGE depuis
-- le 25/11, absent de la table → pas de pastille « Blocage appro » et une
-- proposition de commande.
--
-- Correctif : sage.article_bis devient la source de vérité.
--   - public.sync_appro_article_blocage_from_sage() aligne la table sur SAGE
--     (insertion / mise à jour ; une référence absente de SAGE garde sa ligne
--     comme repli) ;
--   - appelée par sage.publier_lot_en_attente() dès qu'un lot contient
--     article_bis (lot complet du soir), sans jamais bloquer la publication ;
--   - exécutée une fois à l'application de la migration.
-- Aucun lecteur (vues, écrans) n'est modifié : ils lisent toujours la table.
-- =============================================================================

create or replace function public.sync_appro_article_blocage_from_sage(p_lot_id bigint default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'sage'
as $function$
declare
  v_ins integer := 0;
  v_maj integer := 0;
begin
  with src as (
    select distinct on (upper(trim(a.ar_ref)))
           upper(trim(a.ar_ref)) ref,
           coalesce(trim(a.ar_interdirecommande), '0') = '1' interdire,
           coalesce(trim(a.ar_exclure), '0') = '1' exclure,
           nullif(trim(a.vie_produit), '') vie_produit,
           nullif(trim(a.uo_fms), '') uo_fms
      from sage.article_bis a
     where coalesce(trim(a.ar_ref), '') <> ''
     order by upper(trim(a.ar_ref)), a.loaded_at desc nulls last
  ),
  up as (
    insert into public.appro_article_blocage as b
           (reference_article, interdire_commande, exclure, vie_produit, uo_fms, source_fichier, importe_le)
    select s.ref, s.interdire, s.exclure, s.vie_produit, s.uo_fms,
           'SAGE article_bis' || coalesce(' (lot ' || p_lot_id || ')', ''), now()
      from src s
    on conflict (reference_article) do update
       set interdire_commande = excluded.interdire_commande,
           exclure            = excluded.exclure,
           vie_produit        = excluded.vie_produit,
           uo_fms             = excluded.uo_fms,
           source_fichier     = excluded.source_fichier,
           importe_le         = excluded.importe_le
     where (b.interdire_commande, b.exclure, b.vie_produit, b.uo_fms)
           is distinct from
           (excluded.interdire_commande, excluded.exclure, excluded.vie_produit, excluded.uo_fms)
    returning (xmax = 0) inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted)
    into v_ins, v_maj
    from up;

  return jsonb_build_object('inseres', v_ins, 'mis_a_jour', v_maj,
                            'bloques', (select count(*) from public.appro_article_blocage where interdire_commande));
end;
$function$;

revoke all on function public.sync_appro_article_blocage_from_sage(bigint) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Publication des lots : étape 6.c bis ajoutée (reste inchangé)
-- -----------------------------------------------------------------------------
create or replace function sage.publier_lot_en_attente(p_forcer boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'sage', 'public'
as $function$
declare
  v_lot        sage.import_lots%rowtype;
  v_t          text;
  v_attendu    bigint;
  v_stg        bigint;
  v_prod       bigint;
  v_cle        text;
  v_n          bigint;
  v_cols       text;
  v_controle   jsonb := '{}'::jsonb;
  v_sync       jsonb;
  v_debut      timestamptz := clock_timestamp();
  c_baisse_max constant numeric := 0.30;   -- baisse de volume tolérée vs production
  -- 20/10/2026 : le portefeuille non facturé fond légitimement lors de la
  -- facturation en masse de fin de mois -> seuil de baisse relevé à 90 %
  -- pour ces deux tables (garde-fou contre un fichier quasi vide seulement ;
  -- un chargement tronqué reste détecté par le contrôle lignes CSV = lignes chargées)
  c_baisse_max_portefeuille constant numeric := 0.90;
  -- 20/10/2026 : ces 4 tables forment le « monde » stock / CDF / CDC ; elles
  -- doivent arriver ensemble, sinon on publierait un portefeuille neuf face à
  -- un stock ancien (ou l'inverse)
  c_groupe constant text[] := array['stock_depot','bdcf','activite_non_facturee','entete_activite_non_fac'];
  v_seuil      numeric;
  v_manquantes text[];
begin
  select * into v_lot
    from sage.import_lots
   where statut = 'soumis'
   order by id desc
   limit 1
   for update;

  if not found then
    return jsonb_build_object('publie', false, 'raison', 'aucun lot soumis');
  end if;

  update sage.import_lots
     set statut = 'remplace', message = 'Remplacé par le lot ' || v_lot.id
   where statut = 'soumis' and id < v_lot.id;

  begin
    -- même verrou que sync_sage_to_activite_tables : attend la fin d'une
    -- synchro planifiée en cours, et empêche qu'une autre démarre pendant
    -- la publication (verrou réentrant dans la même session).
    perform pg_advisory_xact_lock(78412039981);

    -- 6.0 Groupe stock / CDF / portefeuille : tout ou rien
    if exists (select 1 from jsonb_object_keys(v_lot.attendus) k where k = any (c_groupe)) then
      select array_agg(g) into v_manquantes
        from unnest(c_groupe) g
       where not (v_lot.attendus ? g);
      if v_manquantes is not null then
        v_controle := v_controle || jsonb_build_object('_groupe_incomplet', to_jsonb(v_manquantes));
        raise exception 'Groupe stock / CDF / portefeuille incomplet : fichier(s) % absent(s) du lot - rien n''est publié pour ne pas mélanger deux instants',
          array_to_string(v_manquantes, ', ');
      end if;
    end if;

    -- 6.a Contrôles, table par table, avant de toucher à la production
    for v_t, v_attendu in
      select key, value::bigint from jsonb_each_text(v_lot.attendus)
    loop
      if not v_t = any (sage.import_tables_stagees()) then
        raise exception '%: table non gérée', v_t;
      end if;

      execute format('select count(*) from sage.%I', 'stg_' || v_t) into v_stg;
      execute format('select count(*) from sage.%I', v_t) into v_prod;

      v_controle := v_controle || jsonb_build_object(
        v_t, jsonb_build_object('attendu', v_attendu, 'charge', v_stg, 'actuel', v_prod));

      if v_stg = 0 then
        raise exception '%: aucune ligne chargée', v_t;
      end if;

      if v_stg <> v_attendu then
        raise exception '%: % ligne(s) chargée(s) pour % ligne(s) dans le CSV', v_t, v_stg, v_attendu;
      end if;

      v_seuil := case when v_t in ('activite_non_facturee','entete_activite_non_fac')
                      then c_baisse_max_portefeuille else c_baisse_max end;
      if not p_forcer and v_prod >= 100 and v_stg < v_prod * (1 - v_seuil) then
        raise exception '%: % ligne(s) contre % en production (baisse de plus de % %%) - lot bloqué par sécurité',
          v_t, v_stg, v_prod, round(v_seuil * 100);
      end if;

      -- clé métier : clé primaire de la table de production (hors id technique)
      for v_cle in
        select a.attname::text
          from pg_constraint k
          join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
         where k.conrelid = format('sage.%I', v_t)::regclass
           and k.contype = 'p'
           and a.attname <> 'id'
      loop
        execute format('select count(*) filter (where %1$I is null) + (count(%1$I) - count(distinct %1$I)) from sage.%2$I',
                       v_cle, 'stg_' || v_t)
           into v_n;
        if v_n > 0 then
          raise exception '%: % ligne(s) avec clé % vide ou en double', v_t, v_n, v_cle;
        end if;
      end loop;

      if v_t = 'stock_depot' then
        select count(*) into v_n from sage.stg_stock_depot
         where coalesce(trim(sto_art_num), '') = '' or coalesce(trim(sto_dep_num), '') = '';
        if v_n > 0 then
          raise exception 'stock_depot: % ligne(s) sans référence article ou sans dépôt', v_n;
        end if;
      end if;
    end loop;

    -- 6.a bis (09/11/2026) Traçabilité du flux des CDC : compare la production
    --     (état précédent) et le staging (nouvel état) AVANT remplacement.
    --     Un échec ici ne bloque jamais la publication.
    if v_lot.attendus ? 'activite_non_facturee' and v_lot.attendus ? 'entete_activite_non_fac' then
      begin
        v_n := public.cdc_flux_capturer(v_lot.id);
        v_controle := v_controle || jsonb_build_object('_cdc_flux_evenements', v_n);
      exception when others then
        v_controle := v_controle || jsonb_build_object('_cdc_flux', 'erreur : ' || sqlerrm);
      end;
    end if;

    -- 6.b Remplacement des tables de production (DELETE : les lecteurs
    --     continuent de voir l'ancienne version jusqu'au COMMIT)
    for v_t in select jsonb_object_keys(v_lot.attendus) loop
      select string_agg(quote_ident(a.attname), ', ' order by a.attnum)
        into v_cols
        from pg_attribute a
       where a.attrelid = format('sage.%I', v_t)::regclass
         and a.attnum > 0 and not a.attisdropped
         and exists (
           select 1 from pg_attribute s
            where s.attrelid = format('sage.%I', 'stg_' || v_t)::regclass
              and s.attname = a.attname and not s.attisdropped);

      execute format('delete from sage.%I where true', v_t);
      execute format('insert into sage.%I (%s) select %s from sage.%I', v_t, v_cols, v_cols, 'stg_' || v_t);
    end loop;

    -- 6.c Synchro vers les tables d'activité DANS la même transaction :
    --     stock, CDF et portefeuille CDC deviennent visibles ensemble.
    v_sync := public.sync_sage_to_activite_tables();
    if v_sync ? 'skipped' or coalesce((v_sync ->> 'success')::boolean, true) = false then
      raise exception 'Synchro SAGE -> activité non exécutée : %', v_sync::text;
    end if;

    -- 6.c bis (02/12/2026) Blocage appro / exclusion / vie produit / UO FMS
    --     alignés sur sage.article_bis quand le lot la contient
    --     (un échec ici ne bloque pas la publication)
    if v_lot.attendus ? 'article_bis' then
      begin
        v_controle := v_controle || jsonb_build_object('_blocage_appro',
                        public.sync_appro_article_blocage_from_sage(v_lot.id));
      exception when others then
        v_controle := v_controle || jsonb_build_object('_blocage_appro', 'erreur : ' || sqlerrm);
      end;
    end if;

    -- 6.d Cache des alertes de couverture recalculé sur le nouvel état
    --     (un échec ici ne bloque pas la publication)
    begin
      perform public.refresh_alerte_couverture_stock_cache();
    exception when others then
      v_controle := v_controle || jsonb_build_object('_cache_alerte_couverture', 'erreur : ' || sqlerrm);
    end;

    update sage.import_lots
       set statut = 'publie',
           -- heure réelle de fin (now() = début de transaction, ~5 min plus tôt)
           publie_at = clock_timestamp(),
           duree_publication_s = round(extract(epoch from clock_timestamp() - v_debut)::numeric, 1),
           controle = v_controle,
           sync_resultat = v_sync,
           message = null
     where id = v_lot.id;

    return jsonb_build_object('publie', true, 'lot', v_lot.id, 'controle', v_controle);

  exception when others then
    -- tout ce qui précède est annulé : la production garde le lot précédent
    update sage.import_lots
       set statut = 'rejete',
           controle = v_controle,
           duree_publication_s = round(extract(epoch from clock_timestamp() - v_debut)::numeric, 1),
           message = left(sqlerrm, 2000)
     where id = v_lot.id;
    return jsonb_build_object('publie', false, 'lot', v_lot.id, 'raison', sqlerrm, 'controle', v_controle);
  end;
end;
$function$;

-- Rattrapage immédiat sur l'import du 01/12 au soir
select public.sync_appro_article_blocage_from_sage(242);
