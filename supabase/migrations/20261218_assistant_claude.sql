-- ============================================================================
-- 20261218_assistant_claude.sql — Assistant Claude du compagnon (18/12/2026)
-- ----------------------------------------------------------------------------
-- - assistant_memoire        : mémoire collective CEGECLIM (fiches), lue par
--                              l'assistant avant de répondre ;
-- - assistant_memoire_sync   : journal des synchronisations de la mémoire ;
-- - assistant_conversations / assistant_messages : historique des échanges ;
-- - assistant_sql_lecture()  : requête SQL en lecture seule, bordée ;
-- - assistant_catalogue() / assistant_colonnes() : exploration du schéma.
-- Tout passe par la route serveur /api/assistant (service_role) : RLS activé,
-- aucune policy pour anon / authenticated.
-- ============================================================================

create table if not exists public.assistant_memoire (
  slug text primary key,
  titre text not null,
  description text not null default '',
  aliases text[] not null default '{}',
  contenu text not null,
  source text not null default 'claude',   -- claude = export mémoire Claude d'Arnaud ; compagnon = noté par l'assistant
  actif boolean not null default true,
  maj_par text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  recherche tsvector
);
create index if not exists assistant_memoire_recherche_idx on public.assistant_memoire using gin (recherche);

create or replace function public.assistant_memoire_maj_recherche()
returns trigger language plpgsql set search_path = public as $$
begin
  new.recherche :=
    setweight(to_tsvector('french', coalesce(new.titre,'') || ' ' || array_to_string(new.aliases,' ')), 'A') ||
    setweight(to_tsvector('french', coalesce(new.description,'')), 'B') ||
    setweight(to_tsvector('french', coalesce(new.contenu,'')), 'C');
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_assistant_memoire_recherche on public.assistant_memoire;
create trigger trg_assistant_memoire_recherche
  before insert or update on public.assistant_memoire
  for each row execute function public.assistant_memoire_maj_recherche();

create table if not exists public.assistant_memoire_sync (
  id bigserial primary key,
  synchronise_le timestamptz not null default now(),
  par text,
  nb_fiches int,
  nb_ajoutees int,
  nb_modifiees int,
  nb_desactivees int
);

create table if not exists public.assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  titre text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists assistant_conversations_email_idx on public.assistant_conversations (email, updated_at desc);

create table if not exists public.assistant_messages (
  id bigserial primary key,
  conversation_id uuid not null references public.assistant_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  contenu text not null default '',
  outils jsonb not null default '[]',
  modele text,
  tokens_entree int,
  tokens_sortie int,
  duree_ms int,
  created_at timestamptz not null default now()
);
create index if not exists assistant_messages_conv_idx on public.assistant_messages (conversation_id, id);

alter table public.assistant_memoire enable row level security;
alter table public.assistant_memoire_sync enable row level security;
alter table public.assistant_conversations enable row level security;
alter table public.assistant_messages enable row level security;
revoke all on public.assistant_memoire, public.assistant_memoire_sync, public.assistant_conversations, public.assistant_messages from anon, authenticated;

-- Recherche plein texte dans la mémoire
create or replace function public.assistant_memoire_rechercher(p_texte text, p_limite int default 8)
returns table(slug text, titre text, description text, rang real)
language sql stable
set search_path = public
as $$
  select m.slug, m.titre, m.description,
         ts_rank(m.recherche, websearch_to_tsquery('french', p_texte)) as rang
  from public.assistant_memoire m
  where m.actif
    and (m.recherche @@ websearch_to_tsquery('french', p_texte)
         or m.titre ilike '%' || p_texte || '%'
         or array_to_string(m.aliases, ' ') ilike '%' || p_texte || '%'
         or m.contenu ilike '%' || p_texte || '%')
  order by rang desc nulls last, m.titre
  limit greatest(1, least(coalesce(p_limite, 8), 20));
$$;
revoke all on function public.assistant_memoire_rechercher(text, int) from public, anon, authenticated;
grant execute on function public.assistant_memoire_rechercher(text, int) to service_role;

-- Requête SQL en lecture seule pour l'assistant.
-- Garde-fous : une seule instruction SELECT / WITH, transaction passée en
-- lecture seule, délai max 25 s, schémas système / auth / vault / stockage et
-- fonctions réseau interdits, résultat plafonné (5000 lignes au plus).
create or replace function public.assistant_sql_lecture(p_sql text, p_max_lignes int default 500)
returns jsonb
language plpgsql
volatile
set search_path = public
as $$
declare
  v_sql text := btrim(coalesce(p_sql, ''));
  v_bas text;
  v_max int := greatest(1, least(coalesce(p_max_lignes, 500), 5000));
  v_lignes jsonb;
  v_colonnes jsonb;
  v_total int;
  v_debut timestamptz := clock_timestamp();
begin
  v_sql := regexp_replace(v_sql, ';\s*$', '');
  v_bas := lower(v_sql);

  if v_sql = '' then
    raise exception 'Requête vide';
  end if;
  if v_bas !~ '^\s*(select|with)\s' then
    raise exception 'Seules les requêtes SELECT (ou WITH … SELECT) sont autorisées';
  end if;
  if position(';' in v_sql) > 0 then
    raise exception 'Une seule instruction par requête';
  end if;
  if v_bas ~ '\m(insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|copy|vacuum|call|do|execute|prepare|listen|notify|lock|reset|set|refresh|reindex|cluster|import)\M' then
    raise exception 'Mot-clé interdit dans une requête en lecture';
  end if;
  if v_bas ~ '\m(auth|vault|storage|cron|net|supabase_functions|extensions|pgsodium|realtime|graphql|graphql_public|supabase_migrations)\s*\.'
     or v_bas ~ '(dblink|pg_read|pg_ls_|pg_stat_file|lo_import|lo_export|pg_sleep|pg_terminate|pg_cancel|set_config|current_setting|http_|pg_reload|pg_rotate)' then
    raise exception 'Schéma ou fonction non autorisé pour l''assistant';
  end if;

  set local transaction_read_only = on;
  set local statement_timeout = '25s';

  execute format(
    'select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql, v_max + 1
  ) into v_lignes;

  v_total := jsonb_array_length(v_lignes);
  if v_total > v_max then
    v_lignes := v_lignes - v_max;
  end if;

  -- ordre des colonnes : celui de la requête (jsonb trie les clés, on relit la 1re ligne en json)
  execute format(
    'select coalesce(jsonb_agg(k), ''[]''::jsonb) from (select json_object_keys(to_json(t)) k from (select * from (%s) q limit 1) t) s',
    v_sql
  ) into v_colonnes;

  return jsonb_build_object(
    'colonnes', v_colonnes,
    'lignes', v_lignes,
    'nb_lignes', jsonb_array_length(v_lignes),
    'tronque', v_total > v_max,
    'duree_ms', round(extract(epoch from clock_timestamp() - v_debut) * 1000)
  );
end;
$$;
revoke all on function public.assistant_sql_lecture(text, int) from public, anon, authenticated;
grant execute on function public.assistant_sql_lecture(text, int) to service_role;

-- Catalogue : tables / vues des schémas métier
create or replace function public.assistant_catalogue(p_filtre text default null, p_schema text default null)
returns table(schema_nom text, objet text, type_objet text, lignes_estimees bigint, commentaire text)
language sql stable
set search_path = public
as $$
  select n.nspname::text, c.relname::text,
         case c.relkind when 'r' then 'table' when 'p' then 'table' when 'v' then 'vue' when 'm' then 'vue matérialisée' when 'f' then 'table étrangère' end,
         greatest(c.reltuples, 0)::bigint,
         obj_description(c.oid, 'pg_class')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public','sage','blg')
    and c.relkind in ('r','v','m','p','f')
    and (p_schema is null or n.nspname = p_schema)
    and (p_filtre is null or c.relname ilike '%' || p_filtre || '%' or obj_description(c.oid, 'pg_class') ilike '%' || p_filtre || '%')
  order by n.nspname, c.relname
  limit 300;
$$;
revoke all on function public.assistant_catalogue(text, text) from public, anon, authenticated;
grant execute on function public.assistant_catalogue(text, text) to service_role;

create or replace function public.assistant_colonnes(p_objet text)
returns table(schema_nom text, objet text, colonne text, type_donnee text, position_col int)
language sql stable
set search_path = public
as $$
  select c.table_schema::text, c.table_name::text, c.column_name::text, c.data_type::text, c.ordinal_position::int
  from information_schema.columns c
  where c.table_schema in ('public','sage','blg')
    and (c.table_name = p_objet or (c.table_schema || '.' || c.table_name) = p_objet)
  order by c.table_schema, c.table_name, c.ordinal_position;
$$;
revoke all on function public.assistant_colonnes(text) from public, anon, authenticated;
grant execute on function public.assistant_colonnes(text) to service_role;

-- 20261218b : assistant_sql_lecture en une seule passe (json pour garder l'ordre des colonnes) — appliquée en prod
-- 20261218c : empreinte de la mémoire embarquée
alter table public.assistant_memoire_sync add column if not exists empreinte text;

-- 20261219 : coût réel par réponse
alter table public.assistant_messages
  add column if not exists tokens_cache_lecture int,
  add column if not exists tokens_cache_ecriture int,
  add column if not exists cout_usd numeric(10,4);

-- 20261220 : l'assistant (service_role) lit le schéma BLG
grant usage on schema blg to service_role;
grant select on all tables in schema blg to service_role;
alter default privileges in schema blg grant select on tables to service_role;

-- 20261221_consommation_ia (appliquée en prod) : table ia_usage, peut_voir_consommation_ia(), get_consommation_ia(p_jours),
-- reprise de l'historique de l'assistant. Voir app/admin/consommation-ia et lib/ai/usage.ts.
