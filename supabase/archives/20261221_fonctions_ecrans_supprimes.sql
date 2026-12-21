-- ============================================================================
-- Sauvegarde (21/12/2026) des fonctions supprimées avec les écrans nettoyés :
--   Plan d'expédition FMS, /objectifs, Activité SAGE – statuts BLG,
--   Commandes clients SAGE – BLG. Pour restaurer : exécuter ce fichier.
-- La table public.objectifs_commerciaux a été déplacée dans archive.objectifs_commerciaux
--   (restauration : alter table archive.objectifs_commerciaux set schema public;).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.activite_sage_blg_docs(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date)
 RETURNS TABLE(type_code text, type_ordre integer, numero_piece text, cdc_reference text, rattache_cdc boolean, numero_tiers text, intitule_tiers text, agence text, collaborateur text, date_piece date, date_livraison date, depot text, nb_lignes bigint, quantite numeric, montant_ht numeric, blg_id integer, blg_document_id text, blg_reference text, blg_groupe_code text, blg_groupe_libelle text, blg_groupe_ordre integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
  with l as (
    select
      case al.type_document
        when 'Bon de commande'          then 'CDC'
        when 'Préparation de livraison' then 'PL'
        when 'Bon de livraison'         then 'BL'
        when 'Bon de retour'            then 'BR'
      end as type_code,
      al.numero_piece,
      case when al.type_document = 'Bon de commande' then al.numero_piece
           else nullif(trim(al.numero_piece_bc), '') end as cdc_reference,
      al.numero_tiers_entete,
      al.intitule_tiers_entete,
      al.collaborateur,
      al.date_piece,
      al.date_livraison,
      al.depot,
      al.quantite,
      al.montant_ht
    from public.activite_lignes al
    where al.type_document in ('Bon de commande','Préparation de livraison','Bon de livraison','Bon de retour')
      and upper(trim(coalesce(al.reference_article, ''))) not in ('REF','FEDEX')
      and (p_date_from is null or al.date_piece >= p_date_from)
      and (p_date_to   is null or al.date_piece <= p_date_to)
  ),
  d as (
    select
      l.type_code,
      l.numero_piece,
      l.cdc_reference,
      min(l.numero_tiers_entete)    as numero_tiers,
      min(l.intitule_tiers_entete)  as intitule_tiers,
      min(l.collaborateur)          as collaborateur_ligne,
      min(l.date_piece)             as date_piece,
      min(l.date_livraison)         as date_livraison,
      string_agg(distinct l.depot, ', ') as depot,
      count(*)                      as nb_lignes,
      sum(coalesce(l.quantite, 0))  as quantite,
      sum(coalesce(l.montant_ht, 0)) as montant_ht
    from l
    group by l.type_code, l.numero_piece, l.cdc_reference
  )
  select
    d.type_code,
    case d.type_code when 'CDC' then 1 when 'PL' then 2 when 'BL' then 3 else 4 end,
    d.numero_piece,
    d.cdc_reference,
    d.cdc_reference is not null,
    d.numero_tiers,
    coalesce(e.intitule_tiers, d.intitule_tiers),
    coalesce(af.agence, ap.agence, 'NON AFFECTE'),
    coalesce(nullif(nullif(rt.representant, ''), 'NON AFFECTE'), e.collaborateur, d.collaborateur_ligne),
    coalesce(e.date_piece, d.date_piece),
    coalesce(e.date_livraison, d.date_livraison),
    coalesce(e.depot_stockage, d.depot),
    d.nb_lignes,
    d.quantite,
    d.montant_ht,
    q.id,
    q.document_id,
    q.reference,
    case
      when d.cdc_reference is null and q.id is null then 'SANS_CDC'
      when q.id is null                             then 'ABSENT'
      when q.archivee                                then 'ARCHIVE'
      else 'S' || q.status_fk::text
    end,
    case
      when d.cdc_reference is null and q.id is null then 'Sans CDC (non rattaché)'
      when q.id is null                             then 'CDC absente de BLG'
      when q.archivee                                then 'Archives'
      else coalesce(sv.libelle, 'Statut ' || q.status_fk::text)
    end,
    case
      when d.cdc_reference is null and q.id is null then 999
      when q.id is null                             then 990
      when q.archivee                                then 900
      else coalesce(sv.ordre, 800)
    end
  from d
  left join public.activite_entete e on e.numero_piece = d.numero_piece
  left join public.ref_tiers rt       on rt.numero = d.numero_tiers
  left join public.collaborateur_alias af
         on af.alias_key = upper(trim(nullif(nullif(rt.representant, ''), 'NON AFFECTE')))
  left join public.collaborateur_alias ap
         on ap.alias_key = upper(trim(coalesce(e.collaborateur, d.collaborateur_ligne)))
  left join lateral (
    select sq.id, sq.document_id, sq.reference, sq.status_fk,
           (sq.internal_tag = 'archive' or sq.archive_reason_fk is not null) as archivee
    from blg.sale_quote sq
    where sq.type = 'sale'
      and sq.reference = coalesce(d.cdc_reference, d.numero_piece)
    order by (sq.internal_tag = 'archive' or sq.archive_reason_fk is not null), sq.id desc
    limit 1
  ) q on true
  left join public.blg_statut_vente sv on sv.status_fk = q.status_fk
$function$
;

CREATE OR REPLACE FUNCTION public.cdc_blg_entete(p_reference text)
 RETURNS TABLE(cdc_id integer, cdc_reference text, lien_blg text, date_creation date, created_at timestamp with time zone, last_update timestamp with time zone, document_sub_type text, status_fk integer, ordered_by_fk integer, numero_tiers text, intitule_tiers text, representant text, agence text, reference_client text, date_livraison_prevue date, delivery_condition text, delivery_place text, delivery_status text, invoice_status text, statut_livraison text, statut_facturation text, montant_ht numeric, montant_ttc numeric, nb_lignes bigint, qte_totale numeric, qte_a_livrer numeric, qte_en_preparation numeric, qte_livree numeric, qte_facturee numeric, montant_ht_lignes numeric, date_livraison_min date, date_livraison_max date, date_livraison_reelle_min date, date_livraison_reelle_max date, derniere_date_bl date, pieces_bl text, depots_livraison text, derniere_date_facture date, pieces_factures text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
  select
    q.id, q.reference,
    ('https://app.blgcloud.com/dakar-11/?app/sale/quote/edit/' || q.document_id || '#'),
    q.order_date, q.created_at, q.last_update, q.document_sub_type, q.status_fk, q.ordered_by_fk,
    rt.numero, coalesce(pb.company_name, rt.intitule),
    nullif(trim(coalesce(sp.first_name, '') || ' ' || coalesce(sp.last_name, '')), ''),
    em.company_name, q.customer_reference, q.delivery_date_required, q.delivery_condition, q.delivery_place,
    q.delivery_status, q.invoice_status,
    case q.delivery_status
      when 'delivered' then 'Livrée' when 'partiallyDelivered' then 'Liv. partielle'
      when 'notDelivered' then 'Non livrée' else 'Non concernée' end,
    case q.invoice_status
      when 'invoiced' then 'Facturée' when 'partiallyInvoiced' then 'Fact. partielle'
      when 'notInvoiced' then 'Non facturée' else coalesce(q.invoice_status, '—') end,
    q.amount::numeric, q.amount_with_tax::numeric,
    coalesce(a.nb_lignes, 0), coalesce(a.qte_totale, 0), coalesce(a.qte_a_livrer, 0), coalesce(a.qte_en_preparation, 0),
    coalesce(a.qte_livree, 0), coalesce(a.qte_facturee, 0), coalesce(a.montant_ht_lignes, 0),
    a.date_livraison_min, a.date_livraison_max, a.date_livraison_reelle_min, a.date_livraison_reelle_max,
    liv.derniere_date_bl, liv.pieces_bl, liv.depots_livraison,
    fac.derniere_date_facture, fac.pieces_factures
  from blg.sale_quote q
  left join lateral (
    select count(*) as nb_lignes, sum(l.quantite) as qte_totale, sum(l.qte_a_livrer) as qte_a_livrer,
           sum(l.qte_en_preparation) as qte_en_preparation, sum(l.qte_livree) as qte_livree,
           sum(l.qte_facturee) as qte_facturee, sum(l.montant_ht) as montant_ht_lignes,
           -- date demandée (rarement saisie dans BLG) et date réelle de livraison, séparées
           min(l.date_livraison_demandee) as date_livraison_min,
           max(l.date_livraison_demandee) as date_livraison_max,
           min(l.date_livraison_reelle) as date_livraison_reelle_min,
           max(l.date_livraison_reelle) as date_livraison_reelle_max
    from public.v_cdc_blg_lignes l where l.cdc_id = q.id
  ) a on true
  left join lateral (
    select max(v.date_livraison) as derniere_date_bl, string_agg(distinct v.bl_reference, ', ') as pieces_bl,
           string_agg(distinct v.depot, ', ') as depots_livraison
    from public.v_cdc_blg_livraisons v where v.cdc_id = q.id
  ) liv on true
  left join lateral (
    select max(f.date_facture) as derniere_date_facture, string_agg(distinct f.facture_reference, ', ') as pieces_factures
    from public.v_cdc_blg_factures f where f.cdc_id = q.id
  ) fac on true
  left join public.ref_tiers rt on rt.blg_id_tiers = q.ordered_by_fk::text
  left join blg.partner_base_partner pb on pb.id = q.ordered_by_fk
  left join blg.partner_base_partner sp on sp.id = q.salesperson_contact_fk
  left join blg.partner_base_partner em on em.id = q.emitter_fk
  where q.type = 'sale'
    and coalesce(q.document_sub_type, 'equipment') in ('equipment', 'distribution')
    and q.reference = p_reference;
$function$
;

CREATE OR REPLACE FUNCTION public.cdc_sage_agg(p_reference text)
 RETURNS TABLE(cdc_reference text, nb_lignes bigint, qte_totale numeric, qte_a_livrer numeric, qte_en_preparation numeric, qte_expediee numeric, qte_facturee numeric, qte_facturee_comptabilisee numeric, montant_ht_lignes numeric, montant_ht_a_livrer numeric, montant_ht_livre numeric, montant_ht_facture numeric, nb_lignes_a_livrer bigint, nb_lignes_en_preparation bigint, nb_lignes_expediees bigint, nb_lignes_facturees bigint, date_livraison_min date, date_livraison_max date, derniere_date_bl date, derniere_date_facture date, depots_lignes text, pieces_pl text, pieces_bl text, pieces_factures text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
  select
    l.cdc_reference,
    count(*),
    sum(coalesce(l.quantite, 0)),
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code = 'A_LIVRER'),
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code = 'EN_PREPARATION'),
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code = 'EXPEDIEE'),
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code in ('FACTUREE', 'FACTUREE_COMPTA')),
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code = 'FACTUREE_COMPTA'),
    sum(coalesce(l.montant_ht, 0)),
    sum(coalesce(l.montant_ht, 0)) filter (where l.etat_code = 'A_LIVRER'),
    sum(coalesce(l.montant_ht, 0)) filter (where l.etat_code in ('EXPEDIEE', 'FACTUREE', 'FACTUREE_COMPTA')),
    sum(coalesce(l.montant_ht, 0)) filter (where l.etat_code in ('FACTUREE', 'FACTUREE_COMPTA')),
    count(*) filter (where l.etat_code = 'A_LIVRER'),
    count(*) filter (where l.etat_code = 'EN_PREPARATION'),
    count(*) filter (where l.etat_code = 'EXPEDIEE'),
    count(*) filter (where l.etat_code in ('FACTUREE', 'FACTUREE_COMPTA')),
    min(l.date_livraison),
    max(l.date_livraison),
    max(l.date_bl),
    max(l.date_facture),
    string_agg(distinct l.depot, ', '),
    string_agg(distinct l.document, ', ') filter (where l.etat_code = 'EN_PREPARATION'),
    string_agg(distinct l.document, ', ') filter (where l.etat_code = 'EXPEDIEE'),
    string_agg(distinct l.numero_facture, ', ') filter (where l.numero_facture is not null)
  from public.v_cdc_sage_lignes l
  where l.cdc_reference = p_reference
    and not l.ligne_information
  group by l.cdc_reference;
$function$
;

CREATE OR REPLACE FUNCTION public.cdc_sage_entete(p_reference text)
 RETURNS TABLE(cdc_reference text, date_creation date, numero_tiers text, intitule_tiers text, representant_fiche text, representant_piece text, reference_client text, depot_entete text, lieu_livraison text, date_livraison_prevue date, date_livraison_realisee date, expedition text, etat_sage text, montant_ht numeric, affaire text, observations text, nb_lignes bigint, qte_totale numeric, qte_a_livrer numeric, qte_en_preparation numeric, qte_expediee numeric, qte_facturee numeric, qte_facturee_comptabilisee numeric, montant_ht_lignes numeric, montant_ht_a_livrer numeric, montant_ht_livre numeric, montant_ht_facture numeric, nb_lignes_a_livrer bigint, nb_lignes_en_preparation bigint, nb_lignes_expediees bigint, nb_lignes_facturees bigint, date_livraison_min date, date_livraison_max date, derniere_date_bl date, derniere_date_facture date, depots_lignes text, pieces_pl text, pieces_bl text, pieces_factures text, statut_livraison_code text, statut_livraison text, statut_facturation_code text, statut_facturation text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
  select
    e.numero_piece, e.date_piece, e.numero_tiers, e.intitule_tiers,
    rt.representant, e.collaborateur, e.reference, e.depot_stockage, e.lieu_livraison,
    e.date_livraison, e.date_livraison_realisee, e.expedition, e.etat, e.montant_ht,
    e.affaire, e.observations,
    coalesce(a.nb_lignes, 0), coalesce(a.qte_totale, 0), coalesce(a.qte_a_livrer, 0), coalesce(a.qte_en_preparation, 0),
    coalesce(a.qte_expediee, 0), coalesce(a.qte_facturee, 0), coalesce(a.qte_facturee_comptabilisee, 0),
    coalesce(a.montant_ht_lignes, 0), coalesce(a.montant_ht_a_livrer, 0), coalesce(a.montant_ht_livre, 0),
    coalesce(a.montant_ht_facture, 0), coalesce(a.nb_lignes_a_livrer, 0), coalesce(a.nb_lignes_en_preparation, 0),
    coalesce(a.nb_lignes_expediees, 0), coalesce(a.nb_lignes_facturees, 0), a.date_livraison_min, a.date_livraison_max,
    a.derniere_date_bl, a.derniere_date_facture, a.depots_lignes, a.pieces_pl, a.pieces_bl, a.pieces_factures,
    st.statut_livraison_code, st.statut_livraison, st.statut_facturation_code, st.statut_facturation
  from public.activite_entete e
  left join public.cdc_sage_agg(p_reference) a on a.cdc_reference = e.numero_piece
  left join public.ref_tiers rt on rt.numero = e.numero_tiers
  cross join lateral public.cdc_sage_statuts(a.nb_lignes, a.qte_a_livrer, a.qte_en_preparation, a.qte_expediee, a.qte_facturee, a.qte_facturee_comptabilisee) st
  where e.type_document = '1'
    and e.numero_piece = p_reference;
$function$
;

CREATE OR REPLACE FUNCTION public.get_activite_sage_blg_liste(p_type text DEFAULT NULL::text, p_rattache boolean DEFAULT NULL::boolean, p_groupe_code text DEFAULT NULL::text, p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_agence text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
 SET statement_timeout TO '60s'
AS $function$
declare
  v_rows jsonb;
begin
  with base as materialized (
    select * from public.activite_sage_blg_docs(p_date_from, p_date_to)
  ),
  d as materialized (
    select *
    from base d
    where (p_type is null or d.type_code = p_type)
      and (p_rattache is null or d.rattache_cdc = p_rattache)
      and (p_groupe_code is null or d.blg_groupe_code = p_groupe_code)
      and (p_agence is null or d.agence = p_agence)
  ),
  ids as materialized (
    select distinct blg_id from d where blg_id is not null
  ),
  blg_l as materialized (
    select
      ql.quote_fk,
      count(*) filter (where ql.type = 'part')                                         as nb_lignes,
      count(*) filter (where ql.type = 'part' and coalesce(ql.quantity_not_delivered,0) > 0) as nb_lignes_a_livrer,
      sum(coalesce(ql.quantity, 0)) filter (where ql.type = 'part')                    as quantite
    from blg.sale_quote_line ql
    join ids on ids.blg_id = ql.quote_fk
    group by ql.quote_fk
  )
  select coalesce(jsonb_agg(to_jsonb(r) order by r.date_piece desc nulls last, r.numero_piece), '[]'::jsonb)
    into v_rows
  from (
    select
      d.type_code,
      d.numero_piece,
      d.cdc_reference,
      d.rattache_cdc,
      d.numero_tiers,
      d.intitule_tiers,
      d.agence,
      d.collaborateur,
      d.date_piece,
      d.date_livraison,
      d.depot,
      d.nb_lignes,
      d.quantite,
      round(d.montant_ht, 2) as montant_ht,
      e.etat                 as etat_sage,
      case e.etat
        when '0' then 'Saisi'
        when '1' then 'Confirmé'
        when '2' then case when d.type_code in ('BL','BR') then 'À facturer' else 'Accepté' end
        else e.etat
      end                    as etat_sage_libelle,
      e.reference            as reference_client,
      nullif(trim(concat_ws(' · ', nullif(trim(e.observations), ''), nullif(trim(e.notes), ''))), '') as commentaire,
      e.expedition,
      e.lieu_livraison,
      d.blg_id,
      d.blg_document_id,
      d.blg_reference,
      d.blg_groupe_code,
      d.blg_groupe_libelle,
      q.delivery_status      as blg_delivery_status,
      q.invoice_status       as blg_invoice_status,
      q.order_date           as blg_order_date,
      q.created_at           as blg_created_at,
      q.delivery_date_required as blg_date_livraison,
      round(q.amount::numeric, 2) as blg_montant_ht,
      bl.nb_lignes           as blg_nb_lignes,
      bl.nb_lignes_a_livrer  as blg_nb_lignes_a_livrer,
      bl.quantite            as blg_quantite,
      (q.ordered_by_fk is not null and rt.blg_id_tiers is not null
        and q.ordered_by_fk::text = rt.blg_id_tiers::text) as blg_client_ok,
      mv.reference           as blg_bl_reference,
      mv.created_at          as blg_bl_date
    from d
    left join public.activite_entete e on e.numero_piece = d.numero_piece
    left join public.ref_tiers rt       on rt.numero = d.numero_tiers
    left join blg.sale_quote q          on q.id = d.blg_id
    left join blg_l bl                  on bl.quote_fk = d.blg_id
    left join lateral (
      select m.reference, m.created_at
      from blg.movement_movement m
      where d.type_code in ('BL','BR') and m.reference = d.numero_piece
      order by m.id desc
      limit 1
    ) mv on true
  ) r;

  return jsonb_build_object('rows', v_rows);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_activite_sage_blg_matrice(p_date_from date DEFAULT NULL::date, p_date_to date DEFAULT NULL::date, p_agence text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
 SET statement_timeout TO '60s'
AS $function$
declare
  v_rows jsonb;
  v_agences jsonb;
  v_totaux jsonb;
  v_import timestamptz;
begin
  select max(imported_at) into v_import from public.activite_lignes;

  with base as materialized (
    select * from public.activite_sage_blg_docs(p_date_from, p_date_to)
  )
  select
    (select coalesce(jsonb_agg(to_jsonb(x) order by x.type_ordre, x.rattache_cdc desc, x.blg_groupe_ordre), '[]'::jsonb)
     from (
       select
         d.type_code,
         d.type_ordre,
         d.rattache_cdc,
         d.blg_groupe_code,
         d.blg_groupe_libelle,
         d.blg_groupe_ordre,
         count(distinct d.numero_piece) as nb_docs,
         sum(d.nb_lignes)               as nb_lignes,
         round(sum(d.montant_ht), 2)    as montant_ht
       from base d
       where p_agence is null or d.agence = p_agence
       group by 1,2,3,4,5,6
     ) x),
    (select coalesce(jsonb_agg(distinct b.agence order by b.agence), '[]'::jsonb) from base b),
    (select coalesce(jsonb_agg(jsonb_build_object(
              'cle', coalesce(t.type_code, '*') || '|' ||
                     case when t.g_rat = 1 then '*' when t.rattache_cdc then '1' else '0' end || '|' ||
                     coalesce(t.blg_groupe_code, '*'),
              'nb_docs', t.nb_docs)), '[]'::jsonb)
     from (
       select d.type_code, d.rattache_cdc, d.blg_groupe_code,
              grouping(d.rattache_cdc) as g_rat,
              count(distinct d.type_code || '|' || d.numero_piece) as nb_docs
       from base d
       where p_agence is null or d.agence = p_agence
       group by grouping sets ((d.type_code), (d.type_code, d.rattache_cdc), (d.type_code, d.blg_groupe_code), (d.blg_groupe_code), ())
     ) t)
  into v_rows, v_agences, v_totaux;

  return jsonb_build_object(
    'imported_at', v_import,
    'rows', v_rows,
    'agences', v_agences,
    'totaux', v_totaux,
    'statuts', (
      select coalesce(jsonb_agg(jsonb_build_object('status_fk', status_fk, 'libelle', libelle, 'ordre', ordre, 'a_qualifier', a_qualifier) order by ordre), '[]'::jsonb)
      from public.blg_statut_vente
    )
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_cdc_comparaison_lignes(p_reference text)
 RETURNS TABLE(cdc_reference text, cle_article text, reference_article text, designation text, presence text, sage_qte_commandee numeric, sage_qte_a_livrer numeric, sage_qte_en_preparation numeric, sage_qte_livree numeric, sage_qte_facturee numeric, sage_montant_ht numeric, sage_etats text, sage_date_livraison date, blg_qte_commandee numeric, blg_qte_a_livrer numeric, blg_qte_en_preparation numeric, blg_qte_livree numeric, blg_qte_facturee numeric, blg_montant_ht numeric, blg_etats text, blg_date_livraison date, ecart_commande boolean, ecart_livraison boolean, ecart_facturation boolean, ecart_montant boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
with sl as (
  select
    l.cdc_reference,
    coalesce(l.blg_part_id::text, 'REF:' || upper(trim(coalesce(l.reference_article, '')))) as cle_article,
    min(l.reference_article) as reference_article,
    min(l.designation) as designation,
    sum(coalesce(l.quantite, 0)) as qte_commandee,
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code = 'A_LIVRER') as qte_a_livrer,
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code = 'EN_PREPARATION') as qte_en_preparation,
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code in ('EXPEDIEE', 'FACTUREE', 'FACTUREE_COMPTA')) as qte_livree,
    sum(coalesce(l.quantite, 0)) filter (where l.etat_code in ('FACTUREE', 'FACTUREE_COMPTA')) as qte_facturee,
    sum(coalesce(l.montant_ht, 0)) as montant_ht,
    string_agg(distinct l.etat_libelle, ', ') as etats,
    min(l.date_livraison) as date_livraison
  from public.v_cdc_sage_lignes l
  where l.cdc_reference = p_reference and not l.ligne_information
  group by l.cdc_reference, 2
),
bl as (
  select
    l.cdc_reference,
    coalesce(l.blg_part_id::text, 'REF:' || upper(trim(coalesce(l.article_reference, '')))) as cle_article,
    min(l.article_reference) as reference_article,
    min(l.designation) as designation,
    sum(l.quantite) as qte_commandee,
    sum(l.qte_a_livrer) as qte_a_livrer,
    sum(l.qte_en_preparation) as qte_en_preparation,
    sum(l.qte_livree) as qte_livree,
    sum(l.qte_facturee) as qte_facturee,
    sum(l.montant_ht) as montant_ht,
    string_agg(distinct l.etat_libelle, ', ') as etats,
    min(coalesce(l.date_livraison_demandee, l.date_livraison_reelle)) as date_livraison
  from public.v_cdc_blg_lignes l
  where l.cdc_reference = p_reference
  group by l.cdc_reference, 2
)
select
  coalesce(sl.cdc_reference, bl.cdc_reference),
  coalesce(sl.cle_article, bl.cle_article),
  coalesce(sl.reference_article, bl.reference_article),
  coalesce(sl.designation, bl.designation),
  case when sl.cle_article is not null and bl.cle_article is not null then 'LES_DEUX'
       when sl.cle_article is not null then 'SAGE_SEUL' else 'BLG_SEUL' end,
  sl.qte_commandee, sl.qte_a_livrer, sl.qte_en_preparation, sl.qte_livree, sl.qte_facturee, sl.montant_ht, sl.etats, sl.date_livraison,
  bl.qte_commandee, bl.qte_a_livrer, bl.qte_en_preparation, bl.qte_livree, bl.qte_facturee, bl.montant_ht, bl.etats, bl.date_livraison,
  (sl.cle_article is null or bl.cle_article is null
     or abs(coalesce(sl.qte_commandee, 0) - coalesce(bl.qte_commandee, 0)) > 0.001),
  (sl.cle_article is not null and bl.cle_article is not null
     and abs(coalesce(sl.qte_livree, 0) - coalesce(bl.qte_livree, 0)) > 0.001),
  (sl.cle_article is not null and bl.cle_article is not null
     and abs(coalesce(sl.qte_facturee, 0) - coalesce(bl.qte_facturee, 0)) > 0.001),
  (sl.cle_article is not null and bl.cle_article is not null
     and abs(coalesce(sl.montant_ht, 0) - coalesce(bl.montant_ht, 0)) > 1)
from sl
full outer join bl on bl.cdc_reference = sl.cdc_reference and bl.cle_article = sl.cle_article
order by 3;
$function$
;

CREATE OR REPLACE FUNCTION public.get_cdc_comparaison_liste(p_date_from date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
  select jsonb_build_object(
    'refreshed_at', (select m.refreshed_at from public.cdc_cache_meta m where m.cle = 'mv_cdc_comparaison'),
    'erreur', (select m.erreur from public.cdc_cache_meta m where m.cle = 'mv_cdc_comparaison'),
    'rows', coalesce((
      select jsonb_agg(
        -- toutes les colonnes de la vue, moins les listes de pièces (lues dans la fiche)
        to_jsonb(c) - array['sage_pieces_pl', 'sage_pieces_bl', 'sage_pieces_factures', 'blg_pieces_bl', 'blg_pieces_factures',
                            'sage_intitule_tiers', 'blg_intitule_tiers', 'sage_date_creation', 'sage_reference_client',
                            'blg_reference_client', 'sage_date_livraison_min', 'sage_date_livraison_max',
                            'blg_date_livraison_max', 'blg_date_livraison_reelle_min']
        order by c.date_creation desc, c.cdc_reference desc)
      from public.mv_cdc_comparaison c
      where p_date_from is null or c.date_creation >= p_date_from), '[]'::jsonb)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.get_cdc_detail(p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'blg', 'sage'
AS $function$
declare
  v_ref text := trim(p_reference);
  v jsonb;
begin
  -- plpgsql (et non sql) : la fonction n'est jamais « inlinée » dans la requête appelante,
  -- ce qui garantit une évaluation par référence quel que soit le contexte d'appel.
  select jsonb_build_object(
    'sage_entete', (select to_jsonb(s) from public.cdc_sage_entete(v_ref) s limit 1),
    'sage_lignes', coalesce((select jsonb_agg(to_jsonb(l) order by l.etat_ordre, l.document, l.reference_article)
                             from public.v_cdc_sage_lignes l where l.cdc_reference = v_ref), '[]'::jsonb),
    'blg_entete', (select to_jsonb(b) from public.cdc_blg_entete(v_ref) b limit 1),
    'blg_lignes', coalesce((select jsonb_agg(to_jsonb(l) order by l.num_order, l.ligne_id)
                            from public.v_cdc_blg_lignes l where l.cdc_reference = v_ref), '[]'::jsonb),
    'blg_livraisons', coalesce((select jsonb_agg(to_jsonb(l) order by l.date_livraison, l.bl_reference)
                                from public.v_cdc_blg_livraisons l where l.cdc_reference = v_ref), '[]'::jsonb),
    'blg_factures', coalesce((select jsonb_agg(to_jsonb(f) order by f.date_facture, f.facture_reference)
                              from public.v_cdc_blg_factures f where f.cdc_reference = v_ref), '[]'::jsonb),
    'lignes_comparaison', coalesce((select jsonb_agg(to_jsonb(x))
                                    from public.get_cdc_comparaison_lignes(v_ref) x), '[]'::jsonb)
  ) into v;
  return v;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_objectifs_reel_annee(p_annee integer, p_perimetre_type text, p_perimetre_ref text DEFAULT NULL::text)
 RETURNS TABLE(ca_reel numeric, ca_n1 numeric, marge_pct_reel numeric, marge_pct_n1 numeric, nb_clients_gros integer, nb_clients_moyens integer, nb_clients_petits integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  -- TODO Arnaud : brancher sur les vues/indicateurs réels, par exemple :
  --   - CA réel/N-1  : agréger indicateur_ca_mensuel (ou équivalent) filtré
  --                    par année et par le périmètre (agence / collaborateur)
  --   - Marge %      : idem sur la table qui porte le taux de marge, avec
  --                    filtre famille_macro pour les objectifs par famille
  --   - Nb clients   : compter les clients par tranche de CA 12MG (la même
  --                    segmentation gros/moyen/petit déjà utilisée sur les
  --                    écrans clients), pour ce périmètre
  --
  -- En l'état, retourne des NULL explicites plutôt que des zéros trompeurs,
  -- pour que la page Objectifs affiche "réel non disponible" au lieu d'un 0%.
  return query
  select
    null::numeric as ca_reel,
    null::numeric as ca_n1,
    null::numeric as marge_pct_reel,
    null::numeric as marge_pct_n1,
    null::integer as nb_clients_gros,
    null::integer as nb_clients_moyens,
    null::integer as nb_clients_petits;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.get_plan_expedition_fms_detail(p_cle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not plan_exp_autorise() then raise exception 'Accès réservé'; end if;
  return coalesce((select jsonb_agg(to_jsonb(l) order by l.date_livraison, l.numero_document, l.reference_article)
                   from appro_plan_exp_lignes l where l.cle = p_cle and l.statut <> 'AGENCE'), '[]'::jsonb);
end $function$
;

CREATE OR REPLACE FUNCTION public.get_plan_expedition_fms_lignes(p_agence text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not plan_exp_autorise() then raise exception 'Accès réservé'; end if;
  return coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('categorie', u.categorie, 'libelle', u.libelle,
                     'agence', u.agence, 'anticipation_debut', u.anticipation_debut, 'reception_debut', u.reception_debut)
                   order by u.agence, u.libelle, l.date_livraison, l.numero_document)
                   from appro_plan_exp_lignes l join appro_plan_exp_unites u on u.cle = l.cle
                   where l.statut <> 'AGENCE' and (p_agence is null or u.agence = p_agence)), '[]'::jsonb);
end $function$
;
