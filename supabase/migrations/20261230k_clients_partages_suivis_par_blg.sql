-- Clients partagés (règle B, 30/12/2026) : chaque commercial du « suivi par » de la fiche client BLG voit le client dans le suivi
-- multi-clients et ses filtres, même sans pièce à son nom. Les montants restent ceux des pièces portant son nom.
create or replace view interne.v_client_commerciaux as
with tp as materialized (select * from interne.v_tiers_partenaire),
lien as materialized (
  select distinct l.partner_fk, l.interlocutor_fk from blg.partner_company_interlocutor_link l where l.interlocutor_type = 'salesperson'),
code as (  -- code du compagnon = celui des clients non partagés suivis par ce commercial ; à défaut, le nom de famille
  select distinct on (z.interlocutor_fk) z.interlocutor_fk, z.code from (
    select l.interlocutor_fk, btrim(t.representant) as code, count(*) as n, 1 as prio
      from lien l join tp t on t.partner_id = l.partner_fk
     where not public.tiers_non_affecte(t.representant) group by 1, 2
    union all
    select x.id, c.nom, 0, 2 from blg.partner_base_partner x join public.ref_collaborateurs c
        on strpos(public.collab_key(c.nom_prenom), public.collab_key(x.last_name)) > 0 and strpos(public.collab_key(c.nom_prenom), public.collab_key(x.first_name)) > 0
     where x.id in (select interlocutor_fk from lien) and public.collab_key(x.last_name) <> '' and public.collab_key(x.first_name) <> '') z
  order by z.interlocutor_fk, z.prio, z.n desc, z.code)
select t.numero, c.code as collaborateur, coalesce(nullif(btrim(rc.agence), ''), 'NON AFFECTE') as agence
  from lien l join tp t on t.partner_id = l.partner_fk join code c on c.interlocutor_fk = l.interlocutor_fk
  left join public.ref_collaborateurs rc on rc.nom = c.code
 where not public.tiers_non_affecte(c.code);
revoke all on interne.v_client_commerciaux from public, anon, authenticated;

do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('public.rebuild_synthese_multi_clients_cache(integer, text[])'::regprocedure);
  n := replace(v, E'      and not public.tiers_non_affecte(x.agence_collaborateur)\n  ),\n  base_rows as (',
E'      and not public.tiers_non_affecte(x.agence_collaborateur)\n    -- Commerciaux du « suivi par » de la fiche client BLG, même sans pièce à leur nom.\n    union\n    select t.numero, ''collab''::text, s.collaborateur, s.agence\n    from tiers_norm t\n    join suivis s on s.numero = t.numero\n    where t.non_affecte\n    union\n    select t.numero, ''agence''::text, s.agence, s.agence\n    from tiers_norm t\n    join suivis s on s.numero = t.numero\n    where t.non_affecte and not public.tiers_non_affecte(s.agence)\n  ),\n  base_rows as (');
  if n = v then raise exception 'parts : bloc introuvable'; end if;
  v := n;
  n := replace(v, E'  parts as (\n    select distinct t.numero, ''collab''', E'  suivis as materialized (select numero, collaborateur, agence from interne.v_client_commerciaux),\n  parts as (\n    select distinct t.numero, ''collab''');
  if n = v then raise exception 'suivis : bloc introuvable'; end if;
  execute n;
end $mig$;
