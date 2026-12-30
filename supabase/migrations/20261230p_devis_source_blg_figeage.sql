-- Corrige l'essai du 30/12 : un devis ouvert (sans date de commande) était retiré au 2e passage.
-- Un devis se fige dès sa commande ; commandé le jour de sa création, il suit le document jusqu'au soir. Tant que le client est inconnu, il est relu.
-- Un devis déjà enregistré reste même s'il est ensuite annulé ou archivé dans BLG (sinon le taux de transformation serait faussé).
do $mig$
declare v text; n text;
begin
  v := pg_get_functiondef('interne.refresh_devis_blg()'::regprocedure);
  n := replace(v, '  create unique index on _doc (id);',
$x$  create unique index on _doc (id);
  alter table _doc add column fige boolean not null default false;
  update _doc q set fige = true
   where q.commande is not null and (q.commande > q.cree or (now() at time zone 'Europe/Paris')::date > q.cree)
     and exists (select 1 from public.devis_lignes v where v.numero_piece = q.reference and v.source_import = 'blg' and v.numero_tiers_entete is not null);$x$);
  if n = v then raise exception 'bloc 1'; end if; v := n;
  n := replace(v, $x$       and not (q.commande > q.cree and exists (select 1 from public.devis_lignes v where v.numero_piece = q.reference and v.source_import = 'blg')))$x$, $x$       and not q.fige)$x$);
  if n = v then raise exception 'bloc 2'; end if; v := n;
  n := replace(v, $x$       and not exists (select 1 from _doc q where q.reference = v.numero_piece and q.commande > q.cree);$x$, $x$       and exists (select 1 from _doc q where q.reference = v.numero_piece and not q.fige);$x$);
  if n = v then raise exception 'bloc 3'; end if; v := n;
  n := replace(v, $x$v.numero_piece = q.reference and q.commande > q.cree and v.date_bc is distinct from q.commande$x$, $x$v.numero_piece = q.reference and q.fige and v.date_bc is distinct from q.commande$x$);
  if n = v then raise exception 'bloc 4'; end if; v := n;
  n := replace(v, 'devis encore vivant qui n''existent plus, ou devis archivé dans BLG.', 'devis non figé qui n''existent plus dans BLG.');
  execute n;
end $mig$;
