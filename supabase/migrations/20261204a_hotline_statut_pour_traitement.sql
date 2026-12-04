-- (04/12/2026) Hotline : nouveau statut « Pour traitement » (POUR_TRAITEMENT).
-- Posé à la main depuis la console ; ticket non résolu (compté dans les actifs),
-- affiché en fin de liste avec sa propre couleur.

alter table public.hotline_tickets drop constraint if exists hotline_tickets_statut_check;
alter table public.hotline_tickets
  add constraint hotline_tickets_statut_check
  check (statut = any (array['OUVERT', 'EN_COURS', 'ATTENTE_CLIENT', 'ESCALADE', 'POUR_TRAITEMENT', 'RESOLU']));

-- Les listes de statuts « actifs » des fonctions SQL intègrent le nouveau statut
-- (même définition, seule la liste change).
do $$
declare
  f record;
  def text;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('hotline_stats', 'hotline_recherche')
  loop
    def := pg_get_functiondef(f.oid);
    if position('POUR_TRAITEMENT' in def) = 0 then
      def := replace(def, '''ATTENTE_CLIENT'', ''ESCALADE'')', '''ATTENTE_CLIENT'', ''ESCALADE'', ''POUR_TRAITEMENT'')');
      execute def;
    end if;
  end loop;
end $$;
