-- Écran « Encours clients BLG », onglet « Factures > 3 mois non acquittées » — 14/12/2026
-- Liste des factures et avoirs clients BLG émis il y a plus de p_mois mois (3 par défaut)
-- et toujours notés non acquittés (statut 59, ou 36), avec le client. Ces factures sont
-- exclues de l'encours par défaut : la liste sert à les vérifier dans SAGE (réellement dues ou
-- règlement non remonté dans BLG).
-- Réservé au droit Projet BLG (can_projetblg) ou aux administrateurs (can_autorisation).

CREATE OR REPLACE FUNCTION public.get_factures_anciennes_non_acquittees_blg(p_mois integer DEFAULT 3)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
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
    'date_limite', (current_date - make_interval(months => greatest(coalesce(p_mois, 3), 0)))::date,
    'factures', coalesce((
      select jsonb_agg(jsonb_build_object(
               'pid', f.partner_id,
               'n', t.numero_tiers,
               'c', t.intitule_tiers,
               's', coalesce(rt.mise_en_sommeil, false),
               'r', f.reference,
               'd', f.invoice_date,
               'e', case when f.due_date > date '1900-01-01' then f.due_date end,
               'a', f.avoir,
               'm', round(f.amount_total::numeric, 2),
               'du', round(f.reste_du::numeric, 2)
             ) order by f.invoice_date, f.reference)
      from (
        select coalesce(i.payer_fk, i.invoicee_fk) as partner_id, i.reference, i.invoice_date, i.due_date,
               i.type = 'customerRefundDocument' as avoir, i.amount_total,
               case when i.type = 'customerRefundDocument' then -abs(i.amount_due) else i.amount_due end as reste_du
        from blg.invoice_invoice i
        where i.status_fk in (59, 36)
          and i.type in ('customerInvoiceDocument', 'customerRefundDocument')
          and i.invoice_date < current_date - make_interval(months => greatest(coalesce(p_mois, 3), 0))
      ) f
      left join blg.ref_tiers_blg t on t.partner_id = f.partner_id
      left join public.ref_tiers rt on rt.numero = t.numero_tiers
    ), '[]'::jsonb)
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.get_factures_anciennes_non_acquittees_blg(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_factures_anciennes_non_acquittees_blg(integer) TO authenticated;
