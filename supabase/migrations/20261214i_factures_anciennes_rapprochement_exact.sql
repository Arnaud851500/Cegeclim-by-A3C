-- ÉVOLUTION (2026-12-14) : onglet « Factures > 3 mois non acquittées » — l'estimation SAGE utilise
-- le rapprochement exact au centime (blg.rapprochement_solde_sage, migration
-- 20261214h_rapprochement_solde_sage.sql) quand il existe pour le client ; sinon, l'estimation
-- « règlement des pièces les plus anciennes d'abord » (migration 20261214g).
--
-- Champs ajoutés par pièce :
--   xm : 'exact' (rapprochement au centime) | 'estime' | null (solde inconnu)
-- Champ ajouté à la réponse :
--   rapprochement_at : date du dernier calcul du rapprochement exact

CREATE OR REPLACE FUNCTION public.get_factures_anciennes_non_acquittees_blg(p_mois integer DEFAULT 3)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_limite date := (current_date - make_interval(months => greatest(coalesce(p_mois, 3), 0)))::date;
begin
  if not exists (
    select 1 from public.user_page_access u
    where lower(u.email) = lower(public.current_user_email())
      and (coalesce(u.can_projetblg, false) or coalesce(u.can_autorisation, false))
  ) then
    raise exception 'Accès refusé : droit Projet BLG requis' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'genere_at', now(),
    'date_limite', v_limite,
    'rapprochement_at', (select max(calcule_at) from blg.rapprochement_solde_sage),
    'factures', coalesce((
      with f as (
        select i.id, coalesce(i.payer_fk, i.invoicee_fk) as partner_id, i.reference, i.invoice_date, i.due_date,
               i.type = 'customerRefundDocument' as avoir, i.amount_total,
               (case when i.type = 'customerRefundDocument' then -abs(i.amount_due) else i.amount_due end)::numeric as reste_du
        from blg.invoice_invoice i
        where i.status_fk in (59, 36)
          and i.type in ('customerInvoiceDocument', 'customerRefundDocument')
      ),
      c as (
        select f.*, t.numero_tiers, t.intitule_tiers,
               coalesce(rt.mise_en_sommeil, false) as sommeil,
               rt.solde_comptable::numeric as solde,
               rt.updated_at as solde_au,
               rs.methode as methode_rapprochement,
               rs.dans_solde_ids,
               sum(f.reste_du) over (
                 partition by coalesce(t.numero_tiers, f.partner_id::text)
                 order by f.invoice_date desc, f.reference desc
                 rows between unbounded preceding and current row) as cumul_apres
        from f
        left join blg.ref_tiers_blg t on t.partner_id = f.partner_id
        left join public.ref_tiers rt on rt.numero = t.numero_tiers
        left join blg.rapprochement_solde_sage rs on rs.numero_tiers = t.numero_tiers
      ),
      e as (
        select c.*,
               case
                 when c.solde is null then null
                 when c.methode_rapprochement = 'exact' then
                   case when c.id = any(c.dans_solde_ids) then 0 else c.reste_du end
                 when c.avoir then case when c.cumul_avant_calc >= c.solde then c.reste_du else 0 end
                 else c.reste_du - least(greatest(c.solde - c.cumul_avant_calc, 0), c.reste_du)
               end as regle_sage
        from (select c.*, c.cumul_apres - c.reste_du as cumul_avant_calc from c) c
      )
      select jsonb_agg(jsonb_build_object(
               'pid', e.partner_id,
               'n', e.numero_tiers,
               'c', e.intitule_tiers,
               's', e.sommeil,
               'r', e.reference,
               'd', e.invoice_date,
               'e', case when e.due_date > date '1900-01-01' then e.due_date end,
               'a', e.avoir,
               'm', round(e.amount_total::numeric, 2),
               'du', round(e.reste_du, 2),
               'ss', round(e.solde, 2),
               'ss_au', e.solde_au::date,
               'x', case
                      when e.regle_sage is null then null
                      when abs(e.regle_sage) < 0.005 and abs(e.reste_du) >= 0.005 then 'D'
                      when abs(e.regle_sage - e.reste_du) < 0.005 then 'R'
                      else 'P'
                    end,
               'xr', round(e.regle_sage, 2),
               'xm', case
                       when e.solde is null then null
                       when e.methode_rapprochement = 'exact' then 'exact'
                       else 'estime'
                     end
             ) order by e.invoice_date, e.reference)
      from e
      where e.invoice_date < v_limite
    ), '[]'::jsonb)
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.get_factures_anciennes_non_acquittees_blg(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_factures_anciennes_non_acquittees_blg(integer) TO authenticated;
