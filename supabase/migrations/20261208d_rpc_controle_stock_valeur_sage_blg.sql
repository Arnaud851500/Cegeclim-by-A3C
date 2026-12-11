-- ============================================================================
-- 20261208d_rpc_controle_stock_valeur_sage_blg.sql
-- Écran « Stock & PUMP SAGE ↔ BLG » (/controle-sage-blg/stock-pump-sage-blg).
-- La vue v_controle_stock_valeur_sage_blg reste fermée à anon/authenticated ;
-- cette RPC la sert en un seul JSON (pas de limite de lignes PostgREST)
-- aux utilisateurs ayant le droit Projet BLG (ou Autorisation).
-- ============================================================================

create or replace function public.get_controle_stock_valeur_sage_blg()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public', 'pg_temp'
as $function$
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
    'lignes', coalesce((
      select jsonb_agg(to_jsonb(v) order by v.depot, v.reference_article)
      from public.v_controle_stock_valeur_sage_blg v
    ), '[]'::jsonb)
  );
end;
$function$;

revoke all on function public.get_controle_stock_valeur_sage_blg() from public, anon;
grant execute on function public.get_controle_stock_valeur_sage_blg() to authenticated;
