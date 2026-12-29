-- 20261229g — DEEE d'une commande BLG : totale, facturée, restante, par article et par facture (onglet « DEEE par commande »
-- du Portefeuille BLG ↔ SAGE). La ligne DEEE des factures n'est pas rattachée aux commandes : la part est recalculée.
-- ligne_blg = part non encore facturée de la ligne DEEE.
create or replace function public.get_deee_commande(p_reference text)
returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '30s' as $$
declare v_id bigint; v jsonb;
begin
  perform interne.verifier_projet_blg();
  select q.id into v_id from blg.sale_quote q
   where q.reference = upper(btrim(p_reference)) and q.type = 'sale'
   order by (coalesce(q.internal_tag, '') = 'archive'), q.id desc limit 1;
  if v_id is null then return null; end if;
  with l as materialized (
    select l.id, l.type, l.quantity::numeric as q, l.quantity_delivered::numeric as liv, l.quantity_invoiced::numeric as fac, l.unitary_price::numeric as pu,
           coalesce(nullif(p.internal_reference, ''), p.reference) as ref, e.amount::numeric as eco
      from blg.sale_quote_line l
      left join blg.article_part p on p.id = l.article_fk
      left join (select part_fk, sum(amount) as amount from blg.account_eco_contribution group by 1) e on e.part_fk = l.article_fk
     where l.quote_fk = v_id and coalesce(l.internal_tag, '') <> 'archive'
  ), a as (
    select ref, eco, sum(q) as q, sum(liv) as liv, sum(fac) as fac from l where eco is not null and type <> 'ecoContribution' group by 1, 2
  ), f as (
    select i.reference, i.created_at::date as le, sum(il.quantity::numeric) as pieces, round(sum(il.quantity::numeric * l.eco), 2) as deee
      from l join blg.invoice_invoice_line il on il.line_fk = l.id join blg.invoice_invoice i on i.id = il.invoice_fk
     where l.eco is not null and l.type <> 'ecoContribution' group by i.id, 1, 2
  )
  select jsonb_build_object('commande', q.reference, 'client', c.company_name, 'etablissement', e.company_name, 'statut', coalesce(s.libelle, 'Statut ' || q.status_fk),
      'archivee', coalesce(q.internal_tag, '') = 'archive',
      'lien', 'https://app.blgcloud.com/dakar-11/?app/sale/quote/edit/' || q.document_id || '#',
      'ligne_blg', (select round(sum((l.q - coalesce(l.fac, 0)) * l.pu), 2) from l where l.type = 'ecoContribution'),
      'nb_lignes', (select count(*) from l where l.type = 'ecoContribution'),
      'articles', coalesce((select jsonb_agg(jsonb_build_object('ref', a.ref, 'eco', a.eco, 'q', a.q, 'liv', a.liv, 'fac', a.fac) order by a.eco * a.q desc) from a), '[]'::jsonb),
      'factures', coalesce((select jsonb_agg(to_jsonb(f) order by f.le, f.reference) from f), '[]'::jsonb),
      'reste_sage', (select round(sum(al.montant_ttc / 1.2 - al.montant_ht)::numeric, 2) from public.activite_lignes al where al.numero_piece = q.reference or al.numero_piece_bc = q.reference),
      'synchro', q.synced_at) into v
    from blg.sale_quote q
    left join blg.partner_base_partner c on c.id = q.ordered_by_fk
    left join blg.partner_base_partner e on e.id = q.emitter_fk
    left join public.blg_statut_vente s on s.status_fk = q.status_fk
   where q.id = v_id;
  return v;
end $$;
revoke all on function public.get_deee_commande(text) from public, anon;
grant execute on function public.get_deee_commande(text) to authenticated;
