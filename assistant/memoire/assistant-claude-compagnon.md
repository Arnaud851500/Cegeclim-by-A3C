---
titre: Assistant Claude du compagnon
description: L'assistant virtuel intégré au compagnon (API Claude) — mémoire collective, outils, migration OpenAI → Claude
aliases: [assistant compagnon, mémoire collective, mémoire compagnon, API Claude compagnon]
---
- Assistant Claude dans le compagnon via l'API Anthropic, d'abord en écrit, la voix ensuite ; même pertinence que les conversations d'Arnaud avec Claude
- Mémoire collective = ces fiches (table assistant_memoire), exportées de la mémoire Claude d'Arnaud en ne gardant que les sujets CEGECLIM ; mises à jour tant qu'Arnaud continue de travailler directement avec Claude
- Accès depuis l'écran d'accueil, réservé dans un premier temps à Arnaud
- 18/12/2026 : les appels IA « texte » des routes historiques (atelier-ai, résumé vocal, voice-report, atelier-ai-db, actualités, contrôle des pièces CEE, Quand puis-je livrer photo, transferts, tarifs, inventaire) passent par lib/ai/claudeCompat.ts (fetchIA) : API Claude dès que ANTHROPIC_API_KEY est posée sur Vercel, OpenAI sinon ; OpenAI reste pour la retranscription (audio/transcriptions) et la synthèse vocale (audio/speech)
- Modèles : assistant = ASSISTANT_MODEL (défaut claude-opus-5-5) ; routes migrées = CLAUDE_COMPAT_MODEL (défaut claude-sonnet-5-5)
- Mise à jour de la mémoire : fiches assistant/memoire/*.md du dépôt, puis node scripts/build-assistant-memoire.mjs et push ; synchronisation automatique de la table assistant_memoire au premier appel
- 21/12/2026 : l'assistant cherche aussi sur internet (web_search / web_fetch de l'API Claude, 10 $ les 1 000 recherches) pour comparer CEGECLIM au marché ; sources affichées sous la réponse ; aucune donnée interne dans les recherches ; coupure par ASSISTANT_WEB=0 sur Vercel
