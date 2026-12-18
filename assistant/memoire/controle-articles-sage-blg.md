---
titre: Articles SAGE / BLG
description: Écran « Articles SAGE / BLG » (Projet BLG) — règles de comparaison (poids MyStock, n° de série, transport, UO)
aliases: [Articles SAGE / BLG, comparaison articles, /controle-sage-blg/articles]
---
- app/controle-sage-blg/articles/page.tsx, bloc Projet BLG : onglets SAGE / BLG / Comparaison, vue Nomenclatures ; source v_controle_article_sage_blg
- Dans la liste de comparaison, choisir les champs affichés indépendamment des pastilles de filtre
- Règle poids (13/10/2026) : seules les références MyStock = OUI / tag FMS doivent avoir un poids ; incohérence = référence MyStock sans poids dans BLG (vide ou 0), poids SAGE non comparé
- Règle n° de série (13/10/2026) : un article SAGE dont la nomenclature contient un article NUMEROSERIE* doit être dans BLG soit nature « Parc … » + gestion de stock Matériel, soit nature « Classique … » + gestion de stock Classique + gestion des numéros de série Obligatoire ou Facultatif
- Transport : les articles SAGE portant en nomenclature un article TRANSPORTxxx sont transposés dans BLG par un tag Transport du même nom (TransportPV1…), qui déclenche la ligne complémentaire de frais de transport
- UO FMS BLG (cases à cocher) : UO CLASSIQUE, UO PANNEAUX, UO ACCPV, UO BALLOT, UO RUBBERFOOT ; à faire correspondre aux UO SAGE
- Les références commençant par X sont d'anciennes références : un doublon de référence fournisseur entre XABC et ABC dans BLG n'est pas une erreur
