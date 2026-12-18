---
titre: Portefeuille commandes fournisseurs (CDF)
description: Écran « Portefeuille commandes fournisseurs » (Appro, /stock/portefeuille-cdf) — alertes et relances CDF, suivi containers CONT Hitachi
aliases: [portefeuille fournisseurs, pilotage CDF, suivi containers, alertes appro, relances fournisseurs, CONT]
---
- Pilotage des CDF pour des routines de nettoyage, relance et alerte, distinct de [[calcul-besoin-appro]]
- Alertes : CDF « CONT » Hitachi (containers Asie) 9-10 semaines avant livraison estimée (n° de container, booking) ; commandes SANS AR vers FMS après X jours ; relance des CDF dont dépendent des CDC
- N° de container saisi dans SAGE en commentaire des lignes ; a priori un container par commande ; AR lu dans le statut SAGE (« AR OK ») ; une CDF CONT « AR OK » sans n° de container remonte dans l'alerte
- Suivi bateau via site gratuit (MSC, CMA CGM) ; relevé Claude quotidien (matin) via le bouton « Lancer la mise à jour Claude des dates de containers » (Arnaud, Julien j.ithurbide@, Lydia l.duval@)
- Écran : CDF hors FMS masquées par défaut ; filtres qualité fournisseur et famille macro ; CDF à plusieurs dates = ligne dépliable par date ; vue « par échéance »
- Code couleur quand le bateau est arrivé au port puis déchargé ; plus d'alerte « Marge critique » ensuite ; date de RDV de déchargement FMS saisissable par container (rouge si incohérente), reprise auto depuis les commentaires CDF
- Poids, volumes et dimensions des articles dans la table articles BLG (estimation des palettes)
