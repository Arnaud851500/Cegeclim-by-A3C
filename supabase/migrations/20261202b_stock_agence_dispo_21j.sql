-- ============================================================================
-- Analyse stock dépôt — dispo à terme sur 21 jours et quantité à sourcer (02/12/2026, Arnaud)
-- ----------------------------------------------------------------------------
-- dispo_terme_21j = stock réel − en préparation + CDF (commandé) + transit − CDC à livrer
--                   sous 21 jours (retards compris). Les CDC au-delà de 21 jours sont ignorées.
--  * Références en MIN / MAX : à approvisionner (manque) si dispo_terme_21j < MIN,
--    quantité = MAX − dispo_terme_21j.
--  * Références sans MIN / MAX : à sourcer = −dispo_terme_21j quand il est négatif ;
--    type : MYSTOCK d'un dépôt agence → transfert depuis FMS ; dépôt central → commande
--    d'achat ; sinon commande d'achat ou transfert inter-dépôt.
-- ============================================================================
do $mig$
declare v text; a text[]; b text[]; i int;
begin
  v := pg_get_functiondef('public.get_stock_agence_analyse(text,date)'::regprocedure);
  a := array[
    'greatest(qte - greatest(res, 0), 0) libre,',
    'case when decision_eff = ''STOCKER'' and aterme + transit < smin then smax - greatest(aterme + transit, 0) else 0 end',
    '''blg_id'', blg_id, ''ref_remplacante'''];
  b := array[
    E'greatest(qte - greatest(res, 0), 0) libre,\n           qte - prepa + cde + transit - cdc_21j dispo_terme_21j,',
    'case when decision_eff = ''STOCKER'' and dispo_terme_21j < smin then smax - dispo_terme_21j else 0 end',
    '''blg_id'', blg_id, ''dispo_terme_21j'', dispo_terme_21j, '
      || '''a_sourcer_qte'', case when decision_eff <> ''STOCKER'' and dispo_terme_21j < 0 then -dispo_terme_21j else 0 end, '
      || '''a_sourcer_valeur'', round(coalesce(pu, 0) * case when decision_eff <> ''STOCKER'' and dispo_terme_21j < 0 then -dispo_terme_21j else 0 end, 2), '
      || '''a_sourcer_type'', case when decision_eff <> ''STOCKER'' and dispo_terme_21j < 0 then case when d.central then ''ACHAT'' '
      || 'when mystock then ''TRANSFERT_FMS'' else ''ACHAT_OU_TRANSFERT'' end end, ''ref_remplacante'''];
  for i in 1 .. array_length(a, 1) loop
    if position(a[i] in v) = 0 then raise exception 'get_stock_agence_analyse : motif % introuvable', i; end if;
    v := replace(v, a[i], b[i]);
  end loop;
  execute v;
end $mig$;
