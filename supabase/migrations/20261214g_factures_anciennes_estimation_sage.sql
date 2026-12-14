-- ÉVOLUTION (2026-12-14) : onglet « Factures > 3 mois non acquittées » — estimation, facture par
-- facture, de ce qui est probablement déjà réglé dans SAGE.
--
-- La base ne contient pas les écritures comptables SAGE, seulement le solde comptable de chaque
-- client (public.ref_tiers.solde_comptable, issu de l'export clients SAGE). Hypothèse : les
-- règlements soldent les pièces les plus anciennes en premier. Pour chaque client SAGE, les pièces
-- BLG non acquittées (toutes dates, avoirs compris) sont cumulées de la plus récente à la plus
-- ancienne ; tant que le cumul reste dans le solde SAGE, la pièce est « dans le solde » (dû), au-delà
-- elle est « probablement réglée dans SAGE » ; la pièce à cheval est « partiellement couverte ».
--
-- Nouveaux champs par pièce :
--   ss : solde comptable SAGE du client (null si client absent du référentiel SAGE)
--   ss_au : date de mise à jour du solde
--   x  : estimation 'R' probablement réglée dans SAGE, 'P' partiellement, 'D' dans le solde SAGE
--        (dû), null si solde inconnu
--   xr : montant TTC estimé réglé dans SAGE (0 pour 'D', reste dû pour 'R')
-- Limites : un client qui règle dans le désordre, un litige sur une pièce ancienne ou un avoir non
-- imputé faussent l'estimation ; elle sera remplacée par un rapprochement exact quand les écritures
-- clients non lettrées SAGE seront chargées.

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
    'factures', coalesce((
      with f as (
        select coalesce(i.payer_fk, i.invoicee_fk) as partner_id, i.reference, i.invoice_date, i.due_date,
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
               -- cumul des pièces plus récentes (ou égales) que celle-ci, par client SAGE
               sum(f.reste_du) over (
                 partition by coalesce(t.numero_tiers, f.partner_id::text)
                 order by f.invoice_date desc, f.reference desc
                 rows between unbounded preceding and current row) as cumul_apres
        from f
        left join blg.ref_tiers_blg t on t.partner_id = f.partner_id
        left join public.ref_tiers rt on rt.numero = t.numero_tiers
      ),
      e as (
        select c.*,
               case
                 when c.solde is null then null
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
                      when abs(e.regle_sage) < 0.005 then 'D'
                      when abs(e.regle_sage - e.reste_du) < 0.005 then 'R'
                      else 'P'
                    end,
               'xr', round(e.regle_sage, 2)
             ) order by e.invoice_date, e.reference)
      from e
      where e.invoice_date < v_limite
    ), '[]'::jsonb)
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.get_factures_anciennes_non_acquittees_blg(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_factures_anciennes_non_acquittees_blg(integer) TO authenticated;
