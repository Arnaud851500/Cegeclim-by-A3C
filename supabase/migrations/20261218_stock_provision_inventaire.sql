-- ============================================================================
-- 20261218_stock_provision_inventaire.sql — Provision pour dépréciation du stock
-- ----------------------------------------------------------------------------
-- Décote (dépréciation) arrêtée à l'inventaire de fin d'exercice, par ligne
-- référence × dépôt, telle que calculée dans le fichier d'inventaire chiffré
-- (colonnes « % de décote », « Qté à décoter », « Valeur décote »,
-- « Année première décote », « Commentaire »). Seules les lignes décotées sont
-- conservées ; la valeur brute de toutes les lignes est dans budget_stock_ouverture.
-- Sert de référence pour recalculer la provision sur le stock courant.
-- ============================================================================

create table if not exists public.stock_provision_inventaire (
  date_inventaire date not null,
  depot           text not null,
  reference       text not null,
  qte_stock       numeric,
  valeur_brute    numeric,
  pct_decote      numeric,
  qte_decotee     numeric,
  valeur_decote   numeric not null,
  annee_1ere_decote int,
  pct_decote_prec numeric,
  commentaire     text,
  importe_le      timestamptz not null default now(),
  primary key (date_inventaire, depot, reference)
);

comment on table public.stock_provision_inventaire is
  'Décote stock arrêtée à l''inventaire (une ligne par référence × dépôt décotée).';

alter table public.stock_provision_inventaire enable row level security;
revoke all on public.stock_provision_inventaire from anon, authenticated;
