---
titre: Pièges techniques Supabase / Vercel
description: Pièges et conventions techniques connus du compagnon (timeouts, pg-safeupdate, RLS, plans génériques, mémoire)
aliases: [pièges Supabase, timeouts, pg-safeupdate, RLS sans policy, conventions techniques]
---
- Timeouts des rôles : anon 3 s, authenticated 30 s, authenticator 90 s
- pg-safeupdate préchargé sur authenticator : tout DELETE / UPDATE sans WHERE dans une fonction appelée via PostgREST échoue (21000) — utiliser TRUNCATE ou un WHERE (y compris sur tables temporaires)
- Activer le RLS sans policy bloque silencieusement les rôles non service_role (incident blg_sync août 2026, todo_actions)
- Fonction SQL paramétrée sur grosse fenêtre : plan générique figé → timeout ; réécrire en PL/pgSQL avec RETURN QUERY EXECUTE … USING
- Rebuild annuel lourd a fait redémarrer Postgres (mémoire) → par trimestres ; job pg_cron multi-instructions avec commit a bloqué le scheduler → une seule instruction par job ; gros rebuilds la nuit 23:00–07:00
- Instance Supabase passée à 4 Go (30/11/2026)
- Préférer apply_migration pour fonctions et pg_cron, execute_sql pour les vérifications ; ne pas déployer d'Edge Function > 50 Ko via l'outil MCP
- Simuler une session utilisateur : set local role authenticated; set local request.jwt.claims = '{"email":"…","role":"authenticated"}'
- Next.js 16 : lire la doc embarquée (node_modules/next/dist/docs) avant d'écrire du code ; proxy.ts refuse tout /api sans jeton Supabase (lib/apiAuthFetch.ts l'ajoute)
- Livrables : fichiers complets, jamais de diffs ; Claude peut pousser directement sur main
