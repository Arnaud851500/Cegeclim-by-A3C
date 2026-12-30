-- 20261229c — Codes BLG (workflow_state) des statuts de BL, relevés le 29/12/2026 sur la base de test
-- par rapprochement avec les compteurs de l'écran BLG (66 = 74, 63 = 27, 16 = 40, 13 = 299 680). Code 3 (11 BL) non identifié.
insert into public.transport_bl_statuts (status_fk, libelle, a_organiser, cle) values
  (66, 'À préparer', true, 'A_PREPARER'), (63, 'À livrer', false, 'A_LIVRER'), (16, 'En livraison', false, 'EN_LIVRAISON')
on conflict (status_fk) do update set libelle = excluded.libelle, cle = excluded.cle;
