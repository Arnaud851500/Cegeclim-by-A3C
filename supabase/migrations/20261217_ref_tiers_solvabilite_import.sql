-- Historique des imports « solvabilité clients » (export SAGE : encours autorisé,
-- assurance crédit, solde comptable, portefeuilles BL/FA et BC/PL, code risque).
-- Chaque import est conservé par date de situation ; les valeurs du jour sont
-- ensuite reportées dans ref_tiers (updated_at = date de l'import), ce qui
-- alimente l'écran de solvabilité (get_solvabilite_client_sage_blg, « solde au »).
create table if not exists public.ref_tiers_solvabilite_import (
  date_situation      date not null,
  numero              text not null,
  encours_autorise    numeric,
  assurance_credit    numeric,
  solde_comptable     numeric,
  portefeuille_bl_fa  numeric,
  portefeuille_bc_pl  numeric,
  code_risque         text,
  importe_le          timestamptz default now(),
  primary key (date_situation, numero)
);

comment on table public.ref_tiers_solvabilite_import is
  'Historique des situations de solvabilité client importées depuis SAGE (une ligne par client et par date).';

alter table public.ref_tiers_solvabilite_import enable row level security;
revoke all on public.ref_tiers_solvabilite_import from anon, authenticated;

-- Report d'une situation dans ref_tiers (exécuté le 17/12/2026 pour le fichier
-- Clients_solvabilité_171226.xlsx : 2 300 clients) :
-- update public.ref_tiers rt
--    set encours_autorise = i.encours_autorise, assurance_credit = i.assurance_credit,
--        solde_comptable = i.solde_comptable, portefeuille_bl_fa = i.portefeuille_bl_fa,
--        portefeuille_bc_pl = i.portefeuille_bc_pl, code_risque = i.code_risque,
--        updated_at = now()
--   from public.ref_tiers_solvabilite_import i
--  where i.date_situation = date '2026-12-17' and i.numero = rt.numero;
