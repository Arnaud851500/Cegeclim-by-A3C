-- Client d'un document BLG : lien connu (ref_tiers.blg_id_tiers), sinon numéro porté par la fiche BLG. La base clients n'est pas modifiée.
create or replace view interne.v_tiers_partenaire as
select distinct on (x.partner_id) x.partner_id, x.numero, x.intitule, x.representant from (
  select p.id as partner_id, r.numero, r.intitule, r.representant, 1 as prio
    from public.ref_tiers r join blg.partner_base_partner p on p.id::text = r.blg_id_tiers
  union all
  select p.id, r.numero, r.intitule, r.representant, 2
    from blg.partner_base_partner p join public.ref_tiers r on r.numero = btrim(p.reference) where p.type = 'company'
  union all
  select p.id, r.numero, r.intitule, r.representant, 3
    from blg.partner_base_partner p join public.ref_tiers r on r.numero = btrim(p.custom_fields::jsonb ->> 'oldSageNumber')
   where p.type = 'company' and p.custom_fields like '%oldSageNumber%') x
order by x.partner_id, x.prio, x.numero;
revoke all on interne.v_tiers_partenaire from public, anon, authenticated;

do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('interne.refresh_commandes_blg()'::regprocedure);
  n := replace(v, 'left join public.ref_tiers rt on rt.blg_id_tiers = q.ordered_by_fk::text', 'left join interne.v_tiers_partenaire rt on rt.partner_id = q.ordered_by_fk');
  if n = v then raise exception 'refresh_commandes_blg : jointure introuvable'; end if;
  execute n;
  v := pg_get_functiondef('interne.calculer_factures_blg(date, boolean, boolean)'::regprocedure);
  n := replace(v, 'left join public.ref_tiers rt on rt.blg_id_tiers = i.ordered_by_fk::text', 'left join interne.v_tiers_partenaire rt on rt.partner_id = i.ordered_by_fk');
  if n = v then raise exception 'calculer_factures_blg : jointure introuvable'; end if;
  execute n;
end $mig$;
