-- Clients et commerciaux lus sur la fiche client BLG (30/12/2026).
-- 1 commercial dans le « suivi par » : c'est celui du client. Plusieurs : client partagé (NON AFFECTE, règle B, montants par pièce).
-- Aucun : la fiche du compagnon ne change pas. Client partagé suivi par un seul commercial : il reste partagé, l'historique ne change pas de main.
create table if not exists interne.journal_tiers_blg (
  id bigint generated always as identity primary key, quand timestamptz not null default now(),
  numero text not null, action text not null, ancien text, nouveau text);
alter table interne.journal_tiers_blg enable row level security;
revoke all on interne.journal_tiers_blg from public, anon, authenticated;

create or replace function interne.sync_tiers_blg() returns jsonb
language plpgsql security definer set search_path to '' set statement_timeout to '120s' as $function$
declare v_n integer; v_nouveaux integer := 0; v_modif integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('sync_tiers_blg')) then return jsonb_build_object('statut', 'deja_en_cours'); end if;

  -- Clients BLG ayant une vente CEGECLIM récente et inconnus du compagnon.
  create temp table _nouveaux on commit drop as
    select p.id, btrim(p.reference) as numero, btrim(p.company_name) as intitule, p.company_number, p.vat_id, p.address
      from blg.partner_base_partner p
     where p.type = 'company' and nullif(btrim(p.reference), '') is not null and nullif(btrim(p.company_name), '') is not null
       and not exists (select 1 from interne.v_tiers_partenaire t where t.partner_id = p.id)
       and not exists (select 1 from public.ref_tiers r where r.numero = btrim(p.reference))
       and p.company_name !~* '^(cegeclim|ctech|hazia|fms)'
       and exists (select 1 from blg.sale_quote q where q.ordered_by_fk = p.id and q.type = 'sale' and coalesce(q.document_sub_type, '') <> 'service'
                    and q.created_at >= '2026-07-01' and q.emitter_fk in (select e.id from interne.v_etablissements_cegeclim e));
  select count(*) into v_n from _nouveaux;
  if v_n > 200 then raise exception 'Clients BLG : % nouveaux clients d''un coup, ajout refusé', v_n; end if;
  insert into public.ref_tiers (numero, intitule, siret, numero_identifiant, adresse, code_postal, ville, pays, representant, agence_rattachement, prospect, blg_id_tiers, date_creation)
  select n.numero, n.intitule, n.company_number, n.vat_id, n.address ->> 'route', n.address ->> 'zipCode', n.address ->> 'locality', 'France',
         'NON AFFECTE', 'NON AFFECTE', false, n.id::text, current_date
    from _nouveaux n
  on conflict (numero) do nothing;
  get diagnostics v_nouveaux = row_count;
  insert into interne.journal_tiers_blg (numero, action, nouveau) select n.numero, 'client ajouté', n.intitule from _nouveaux n;

  create temp table _rep on commit drop as
    select r.numero, r.representant as ancien,
           case when s.nb = 1 then s.code else 'NON AFFECTE' end as nouveau, case when s.nb = 1 then s.agence else 'NON AFFECTE' end as agence
      from public.ref_tiers r
      join (select c.numero, count(distinct c.collaborateur) as nb, min(c.collaborateur) as code, min(c.agence) as agence
              from interne.v_client_commerciaux c group by c.numero) s on s.numero = r.numero
     where (not public.tiers_non_affecte(r.representant) or (s.nb = 1 and exists (select 1 from _nouveaux n where n.numero = r.numero)))
       and upper(btrim(coalesce(r.representant, ''))) is distinct from upper(btrim(case when s.nb = 1 then s.code else 'NON AFFECTE' end));
  select count(*) into v_n from _rep;
  if v_n > 60 then raise exception 'Clients BLG : % changements de commercial d''un coup, mise à jour refusée', v_n; end if;
  update public.ref_tiers r set representant = x.nouveau, agence_rattachement = x.agence from _rep x where x.numero = r.numero;
  get diagnostics v_modif = row_count;
  insert into interne.journal_tiers_blg (numero, action, ancien, nouveau) select x.numero, 'commercial', x.ancien, x.nouveau from _rep x;
  drop table _nouveaux, _rep;
  return jsonb_build_object('statut', 'ok', 'clients_ajoutes', v_nouveaux, 'commerciaux_modifies', v_modif);
end $function$;
revoke all on function interne.sync_tiers_blg() from public, anon, authenticated;
