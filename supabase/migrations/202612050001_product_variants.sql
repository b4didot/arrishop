begin;

-- Additive defaults preserve all existing product/cart/order values and timestamps.
create function public.valid_product_variants(entries jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare entry jsonb; ids text[] := '{}'; names text[] := '{}';
begin
 if jsonb_typeof(entries) <> 'array' or jsonb_array_length(entries) > 20 then return false; end if;
 for entry in select value from jsonb_array_elements(entries) loop
  if jsonb_typeof(entry) <> 'object'
   or jsonb_typeof(entry->'id') is distinct from 'string'
   or coalesce(entry->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or jsonb_typeof(entry->'name') is distinct from 'string'
   or length(trim(entry->>'name')) not between 1 and 80
   or jsonb_typeof(entry->'price_centavos') is distinct from 'number'
   or (entry->>'price_centavos') !~ '^[0-9]+$'
   or (entry->>'price_centavos')::numeric > 100000000
   or entry->>'id' = any(ids) or lower(trim(entry->>'name')) = any(names)
  then return false; end if;
  ids := array_append(ids, entry->>'id'); names := array_append(names,lower(trim(entry->>'name')));
 end loop;
 return true;
end; $$;
alter table public.products add column variants jsonb not null default '[]' check(public.valid_product_variants(variants));
alter table public.products drop constraint product_photo_collection;
alter table public.products add constraint product_photo_collection check (
 cardinality(image_paths) <= 6 and array_position(image_paths,null) is null
 and ((cardinality(image_paths)=0 and image_path is null)
 or (cardinality(image_paths)>0 and image_path is not null and image_path=any(image_paths)))
);

-- Empty key is the existing single-price product. Never invent variants for old records.
alter table public.cart_items add column variant_key text not null default '';
alter table public.cart_items drop constraint cart_items_pkey;
alter table public.cart_items add primary key(customer_id,product_id,variant_key);
alter table public.order_items add column variant_key text not null default '';

create function public.set_cart_item(target_product uuid, desired_quantity integer, add_to_existing boolean, selected_variant text)
returns void language plpgsql security definer set search_path='' as $$
declare caller uuid:=auth.uid(); current_quantity integer; product public.products;
begin
 if caller is null then raise exception 'Please log in first.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(caller::text,0));
 if selected_variant is null then raise exception 'Please choose an option.'; end if;
 if desired_quantity is null or desired_quantity<0 or desired_quantity>99 then raise exception 'Choose a quantity from 1 to 99.'; end if;
 -- Removal works even after an option/product is removed or archived.
 if desired_quantity=0 then
  delete from public.cart_items where customer_id=caller and product_id=target_product and variant_key=selected_variant; return;
 end if;
 select * into product from public.products where id=target_product for share;
 if not found or product.out_of_stock or product.archived_at is not null then raise exception 'This product is no longer available.'; end if;
 if (selected_variant='' and jsonb_array_length(product.variants)>0)
 or (selected_variant<>'' and not exists(select 1 from jsonb_array_elements(product.variants) v where v->>'id'=selected_variant))
 then raise exception 'Please choose an available option for this product.'; end if;
 select quantity into current_quantity from public.cart_items where customer_id=caller and product_id=target_product and variant_key=selected_variant;
 if add_to_existing then desired_quantity:=desired_quantity+coalesce(current_quantity,0); end if;
 if desired_quantity>99 then raise exception 'You can add up to 99 of each option.'; end if;
 if current_quantity is null and (select count(*) from public.cart_items where customer_id=caller)>=100 then raise exception 'Your cart can hold up to 100 different items.'; end if;
 insert into public.cart_items(customer_id,product_id,variant_key,quantity) values(caller,target_product,selected_variant,desired_quantity)
 on conflict(customer_id,product_id,variant_key) do update set quantity=excluded.quantity;
end; $$;
-- Keep existing clients working for ordinary products; never silently remove all options.
create or replace function public.set_cart_item(target_product uuid, desired_quantity integer, add_to_existing boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin perform public.set_cart_item(target_product,desired_quantity,add_to_existing,''); end; $$;
create function public.change_cart_item(target_product uuid, desired_quantity integer, add_to_existing boolean, selected_variant text)
returns integer language plpgsql security definer set search_path='' as $$
declare total integer;
begin
 perform public.set_cart_item(target_product,desired_quantity,add_to_existing,selected_variant);
 select coalesce(sum(quantity),0)::integer into total from public.cart_items where customer_id=auth.uid();
 return total;
end; $$;
revoke all on function public.set_cart_item(uuid,integer,boolean,text),public.change_cart_item(uuid,integer,boolean,text) from public,anon;
grant execute on function public.set_cart_item(uuid,integer,boolean,text),public.change_cart_item(uuid,integer,boolean,text) to authenticated;

create or replace function public.checkout(request_key uuid, selected_carrier text, chosen_date date) returns uuid language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); existing uuid; order_id uuid; customer public.profiles; total bigint;
begin
  if caller is null then raise exception 'Please log in first.'; end if;
  if request_key is null then raise exception 'Please refresh checkout and try again.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  select id into existing from public.orders where customer_id = caller and checkout_key = request_key;
  if existing is not null then return existing; end if;
  if selected_carrier is null or selected_carrier not in ('jnt', 'lalamove') then raise exception 'Please choose J&T or Lalamove for delivery.'; end if;
  select * into customer from public.profiles where id = caller for share;
  if not found or length(trim(customer.full_name)) = 0 or length(trim(customer.phone)) = 0 or not public.valid_delivery_address(customer.delivery_address_parts) then raise exception 'Please complete your name, phone, and all required delivery address fields in your account.'; end if;
  perform public.check_delivery_day(chosen_date);
  if not exists(select 1 from public.payment_settings where id = 1 and qr_path is not null) then raise exception 'The shop is still setting up payments. Please try again later.'; end if;
  if not exists(select 1 from public.cart_items where customer_id = caller) then raise exception 'Your cart is empty.'; end if;
  perform p.id from public.products p join public.cart_items c on c.product_id = p.id where c.customer_id = caller order by p.id for share of p;
  if exists(select 1 from public.cart_items c join public.products p on p.id = c.product_id where c.customer_id = caller and (p.out_of_stock or p.archived_at is not null
    or (c.variant_key='' and jsonb_array_length(p.variants)>0)
    or (c.variant_key<>'' and not exists(select 1 from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key)))) then raise exception 'An item in your cart is no longer available. Please remove it before checkout.'; end if;
  select sum((case when c.variant_key='' then p.price_centavos else
    (select (v->>'price_centavos')::integer from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key) end)::bigint * c.quantity) into total from public.cart_items c join public.products p on p.id = c.product_id where c.customer_id = caller;
  total := total + case when selected_carrier = 'jnt' then 9900 else 0 end;
  insert into public.orders(customer_id, checkout_key, total_centavos, customer_name, customer_social_name, customer_phone, delivery_address, delivery_address_parts, delivery_carrier, shipping_fee_centavos, delivery_date)
    values (caller, request_key, total, customer.full_name, customer.social_name, customer.phone, public.format_delivery_address(customer.delivery_address_parts), customer.delivery_address_parts, selected_carrier, case when selected_carrier = 'jnt' then 9900 else 0 end, chosen_date) returning id into order_id;
  insert into public.order_items(order_id, product_id, title, unit_price_centavos, quantity, variant_key)
    select order_id, p.id,
      case when c.variant_key='' then p.title else p.title || ' — ' || (select v->>'name' from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key) end,
      case when c.variant_key='' then p.price_centavos else (select (v->>'price_centavos')::integer from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key) end,
      c.quantity, c.variant_key from public.cart_items c join public.products p on p.id = c.product_id where c.customer_id = caller;
  insert into public.order_status_history(order_id, next_status, actor_id) values (order_id, 'pending_payment', caller);
  delete from public.cart_items where customer_id = caller;
  return order_id;
end; $$;

create or replace function public.checkout_before_calendar(request_key uuid, selected_carrier text) returns uuid language plpgsql security definer set search_path = '' as $$
declare caller uuid := auth.uid(); existing uuid; order_id uuid; customer public.profiles; total bigint;
begin
  if caller is null then raise exception 'Please log in first.'; end if;
  if request_key is null then raise exception 'Please refresh checkout and try again.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 0));
  select id into existing from public.orders where customer_id = caller and checkout_key = request_key;
  if existing is not null then return existing; end if;
  if selected_carrier is null or selected_carrier not in ('jnt', 'lalamove') then raise exception 'Please choose J&T or Lalamove for delivery.'; end if;
  select * into customer from public.profiles where id = caller for share;
  if not found or length(trim(customer.full_name)) = 0 or length(trim(customer.phone)) = 0 or not public.valid_delivery_address(customer.delivery_address_parts) then raise exception 'Please complete your name, phone, and all required delivery address fields in your account.'; end if;
  if not exists(select 1 from public.payment_settings where id = 1 and qr_path is not null) then raise exception 'The shop is still setting up payments. Please try again later.'; end if;
  if not exists(select 1 from public.cart_items where customer_id = caller) then raise exception 'Your cart is empty.'; end if;
  perform p.id from public.products p join public.cart_items c on c.product_id = p.id where c.customer_id = caller order by p.id for share of p;
  if exists(select 1 from public.cart_items c join public.products p on p.id = c.product_id where c.customer_id = caller and (p.out_of_stock or p.archived_at is not null
    or (c.variant_key='' and jsonb_array_length(p.variants)>0)
    or (c.variant_key<>'' and not exists(select 1 from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key)))) then raise exception 'An item in your cart is no longer available. Please remove it before checkout.'; end if;
  select sum((case when c.variant_key='' then p.price_centavos else
    (select (v->>'price_centavos')::integer from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key) end)::bigint * c.quantity) into total from public.cart_items c join public.products p on p.id = c.product_id where c.customer_id = caller;
  total := total + case when selected_carrier = 'jnt' then 9900 else 0 end;
  insert into public.orders(customer_id, checkout_key, total_centavos, customer_name, customer_social_name, customer_phone, delivery_address, delivery_address_parts, delivery_carrier, shipping_fee_centavos)
    values (caller, request_key, total, customer.full_name, customer.social_name, customer.phone, public.format_delivery_address(customer.delivery_address_parts), customer.delivery_address_parts, selected_carrier, case when selected_carrier = 'jnt' then 9900 else 0 end) returning id into order_id;
  insert into public.order_items(order_id, product_id, title, unit_price_centavos, quantity, variant_key)
    select order_id, p.id,
      case when c.variant_key='' then p.title else p.title || ' — ' || (select v->>'name' from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key) end,
      case when c.variant_key='' then p.price_centavos else (select (v->>'price_centavos')::integer from jsonb_array_elements(p.variants) v where v->>'id'=c.variant_key) end,
      c.quantity, c.variant_key from public.cart_items c join public.products p on p.id = c.product_id where c.customer_id = caller;
  insert into public.order_status_history(order_id, next_status, actor_id) values (order_id, 'pending_payment', caller);
  delete from public.cart_items where customer_id = caller;
  return order_id;
end; $$;

revoke all on function public.checkout_before_calendar(uuid,text) from public,anon,authenticated;
commit;
