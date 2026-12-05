begin
;
alter table public.order_reviews add column rating integer check(rating between 1 and 5), add column is_visible boolean not null default false
;
create index visible_reviews_date on public.order_reviews(created_at desc,id desc) where is_visible
;
revoke all on function public.submit_order_content(uuid,uuid,text,text,jsonb,text[]) from authenticated
;
create function public.submit_order_content(target_order uuid, entry_id uuid, content_kind text, content text, item_comments jsonb, photos text[], order_rating integer)
returns void language plpgsql security definer set search_path='' as $$
declare existing public.order_reviews;
begin
 if content_kind='review' then
  perform 1 from public.orders where id=target_order and customer_id=auth.uid() for update;
  if not found then raise exception 'Order not found.'; end if;
  if order_rating is null or order_rating not between 1 and 5 then raise exception 'Choose a star rating.'; end if;
  select * into existing from public.order_reviews where order_id=target_order;
  if found and existing.rating is distinct from order_rating then raise exception 'This order already has a review.'; end if;
 end if;
 perform public.submit_order_content(target_order,entry_id,content_kind,content,item_comments,photos);
 if content_kind='review' then update public.order_reviews set rating=order_rating where id=entry_id and customer_id=auth.uid() and rating is null; end if;
end; $$
;
revoke all on function public.submit_order_content(uuid,uuid,text,text,jsonb,text[],integer) from public,anon
;
grant execute on function public.submit_order_content(uuid,uuid,text,text,jsonb,text[],integer) to authenticated
;
create function public.set_review_visibility(target_review uuid, visible boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Administrator access required.'; end if;
 if visible is null then raise exception 'Choose a visibility.'; end if;
 update public.order_reviews set is_visible=visible where id=target_review and (not visible or rating is not null);
 if not found then raise exception 'Review not found or was submitted privately.'; end if;
end; $$
;
revoke all on function public.set_review_visibility(uuid,boolean) from public,anon
;
grant execute on function public.set_review_visibility(uuid,boolean) to authenticated
;
create function public.published_reviews(page_offset integer default 0) returns table(id uuid,overall text,rating integer,photo_paths text[],created_at timestamptz)
language sql stable security definer set search_path='' as $$
 select id,overall,rating,photo_paths,created_at from public.order_reviews where is_visible and rating is not null order by created_at desc,id desc limit 24 offset greatest(0,least(page_offset,1000000));
$$
;
grant execute on function public.published_reviews(integer) to anon,authenticated
;
create function public.published_review_photo(object_name text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.order_reviews where is_visible and rating is not null and object_name=any(photo_paths));
$$
;
grant execute on function public.published_review_photo(text) to anon,authenticated
;
create policy published_review_media on storage.objects for select to anon,authenticated using(bucket_id='order-media' and public.published_review_photo(name))
;
alter table public.order_notifications drop constraint order_notifications_kind_check
;
alter table public.order_notifications add constraint order_notifications_kind_check check(kind in ('order_update','message','review_request','review_received'))
;
create function public.notify_review_event() returns trigger language plpgsql security definer set search_path='' as $$
declare purchase public.orders; category text; event text;
begin
 if tg_table_name='orders' then
  if new.status<>'completed' or old.status='completed' or exists(select 1 from public.order_reviews where order_id=new.id) then return new; end if;
  purchase:=new; category:='review_request'; event:='review_request:'||new.id;
 else
  select * into purchase from public.orders where id=new.order_id;
  category:='review_received'; event:='review_received:'||new.id;
  update public.order_notifications set read_at=now() where order_id=new.order_id and kind='review_request' and read_at is null;
 end if;
 insert into public.order_notifications(recipient_id,order_id,event_key,kind,order_number,status)
 select recipient,purchase.id,event,category,purchase.order_number,purchase.status from
 (select purchase.customer_id recipient union select user_id from public.admin_users) recipients
 on conflict(recipient_id,event_key) do nothing;
 return new;
end; $$
;
revoke all on function public.notify_review_event() from public,anon,authenticated
;
create trigger review_request_notification after update of status on public.orders for each row execute function public.notify_review_event()
;
create trigger review_received_notification after insert on public.order_reviews for each row execute function public.notify_review_event()
;
insert into public.order_notifications(recipient_id,order_id,event_key,kind,order_number,status)
select recipients.recipient,o.id,'review_request:'||o.id,'review_request',o.order_number,o.status
from public.orders o cross join lateral (select o.customer_id recipient union select user_id from public.admin_users) recipients
where o.status='completed' and not exists(select 1 from public.order_reviews r where r.order_id=o.id)
on conflict(recipient_id,event_key) do nothing
;
commit
;