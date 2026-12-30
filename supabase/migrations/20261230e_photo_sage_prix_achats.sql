-- Photo Sage : sur les achats, BLG porte le prix net dans purchase_price et le tarif dans
-- catalogue_price (unitary_price est vide). Corrige le contrôle, la prise de photo et la photo en place.
do $do$
declare d text; a text; b text;
begin
  d := pg_get_functiondef('interne.refresh_alertes_photo(boolean)'::regprocedure);
  a := $x$           coalesce(l.unitary_price, 0)::numeric as pu, coalesce(l.discount, 0)::numeric as rem,
           coalesce(l.unitary_price, 0)::numeric * (1 - coalesce(l.discount, 0)::numeric) as net,$x$;
  b := $x$           v.pu, v.rem, v.net,$x$;
  if strpos(d, a) = 0 then raise exception 'point d''insertion 1 introuvable'; end if;
  d := replace(d, a, b);
  a := $x$      left join blg.sale_quote_line l on l.id = p.ligne_id
$x$;
  if strpos(d, a) = 0 then raise exception 'point d''insertion 2 introuvable'; end if;
  d := replace(d, a, a || $x$      left join lateral (select
             case when p.objet = 'ACHAT' and l.catalogue_price > 0 then l.catalogue_price when p.objet = 'ACHAT' then coalesce(l.purchase_price, 0) else coalesce(l.unitary_price, 0) end::numeric as pu,
             case when p.objet = 'ACHAT' and l.catalogue_price > 0 then 1 - coalesce(l.purchase_price, 0)::numeric / l.catalogue_price::numeric when p.objet = 'ACHAT' then 0 else coalesce(l.discount, 0) end::numeric as rem,
             case when p.objet = 'ACHAT' then coalesce(l.purchase_price, 0)::numeric else coalesce(l.unitary_price, 0)::numeric * (1 - coalesce(l.discount, 0)::numeric) end as net) v on true
$x$);
  execute d;

  d := pg_get_functiondef('interne.prendre_photo_sage(text, text)'::regprocedure);
  a := 'coalesce(l.quantity_delivered, 0), coalesce(l.unitary_price, 0), coalesce(l.discount, 0),';
  if strpos(d, a) = 0 then raise exception 'point d''insertion 3 introuvable'; end if;
  execute replace(d, a, $x$coalesce(l.quantity_delivered, 0),
         case when l.catalogue_price > 0 then l.catalogue_price else coalesce(l.purchase_price, 0) end,
         case when l.catalogue_price > 0 then 1 - coalesce(l.purchase_price, 0)::numeric / l.catalogue_price::numeric else 0 end,$x$);
end $do$;

update interne.photo_sage_lignes p
   set blg_pu = case when l.catalogue_price > 0 then l.catalogue_price else coalesce(l.purchase_price, 0) end,
       blg_remise = case when l.catalogue_price > 0 then 1 - coalesce(l.purchase_price, 0)::numeric / l.catalogue_price::numeric else 0 end
  from blg.sale_quote_line l
 where l.id = p.ligne_id and p.objet = 'ACHAT';

-- retire les fausses alertes fournisseurs
select interne.refresh_alertes_photo(true);
