-- ============================================================================
-- 20261230c_transport_clients_codes_t_z.sql — Contraintes de livraison : codes clients
-- La recherche et le rapprochement écartaient tous les codes T + chiffre et Z :
-- des clients réels (T + 4 chiffres, ZB + 4 chiffres) étaient introuvables.
-- Règle : 1 à 3 lettres puis au moins 3 chiffres ; restent exclus les prospects
-- (T + 5 chiffres ou plus) et les fournisseurs (code terminé par une lettre, ou sans
-- la forme d'un code client). À appliquer après 20261230b ; rejouable.
-- ============================================================================

create or replace function interne.transport_est_client(p_reference text)
returns boolean language sql immutable parallel safe set search_path to 'pg_catalog' as $$
  select coalesce(p_reference ~ '^[A-Z]{1,3}[0-9]{3,}$' and p_reference !~ '^T[0-9]{5,}$', false);
$$;

do $maj$
declare
  v_ancien constant text := $a$p.reference ~ '^[A-Z]{1,3}[0-9]{3,}[A-Z]?$' and p.reference !~ '^(Z|DIV|T[0-9])'$a$;
  v_nouveau constant text := 'interne.transport_est_client(p.reference)';
  v_fonction regprocedure;
  v_def text;
begin
  foreach v_fonction in array array['interne.transport_contraintes_rapprocher()'::regprocedure, 'public.transport_clients_chercher(text)'::regprocedure] loop
    v_def := pg_get_functiondef(v_fonction);
    if strpos(v_def, v_nouveau) > 0 then continue; end if;
    if strpos(v_def, v_ancien) = 0 then raise exception 'Filtre des codes clients introuvable dans %', v_fonction; end if;
    execute replace(v_def, v_ancien, v_nouveau);
  end loop;
end;
$maj$;
