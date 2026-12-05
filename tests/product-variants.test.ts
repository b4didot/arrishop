import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
const a="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222",admin="33333333-3333-4333-8333-333333333333",product="44444444-4444-4444-8444-444444444444";
test("optional variants preserve existing data and validate cart/checkout",async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema public,auth,storage to anon,authenticated,service_role;
 grant execute on function auth.uid() to anon,authenticated,service_role;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,unique(bucket_id,name));
 alter table storage.objects enable row level security;
 grant select,insert,update,delete on storage.objects to anon,authenticated,service_role;
 `);
 for(const file of ["202610130001_initial","202610130002_product_photos","202610130003_product_photo_compatibility","202610130004_delivery_address_parts","202610130007_delivery_carriers","202610130008_social_names","202610130009_required_social_nickname","202610130010_receipt_photos","202610250001_order_workflows"])
  await db.exec(await readFile(new URL(`../supabase/migrations/${file}.sql`,import.meta.url),"utf8"));
 await db.exec(`insert into auth.users(id,email) values('${a}','a@test.example'),('${b}','b@test.example'),('${admin}','admin@test.example');
 insert into public.admin_users values('${admin}');
 insert into public.products(id,title,price_centavos,item_count) values('${product}','Cookies',10000,3);
 update public.profiles set full_name='Customer',phone='09123456789',delivery_address_parts='{"street_address":"12 Main","subdivision":"","barangay":"San Jose","city":"Manila","province":"Metro Manila","zip_code":"0123"}';
 update public.payment_settings set qr_path='payment/qr.png';
 `);
 async function asUser(id:string){await db.exec("reset role");await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec("set role authenticated");}
 async function scalar<T=unknown>(sql:string,params:unknown[]=[]){return(await db.query<{value:T}>(sql,params)).rows[0]?.value;}
 await db.exec(await readFile(new URL("../supabase/migrations/202610250002_notifications_and_cart.sql",import.meta.url),"utf8"));

 await db.exec(await readFile(new URL("../supabase/migrations/202610260001_admin_order_overrides.sql",import.meta.url),"utf8"));
 await db.exec(await readFile(new URL("../supabase/migrations/202610260002_storefront_product_order.sql",import.meta.url),"utf8"));
 await db.exec(await readFile(new URL("../supabase/migrations/202611010001_reviews.sql",import.meta.url),"utf8"));
 const key=crypto.randomUUID();
 const day=String(await scalar("select to_char((now() at time zone 'Asia/Manila')::date+5,'YYYY-MM-DD') as value"));
 await asUser(admin);await db.query("insert into public.delivery_days values($1,true,10)",[day]);
 await asUser(a);await db.query("select public.set_cart_item($1,2)",[product]);
 const historical=String(await scalar("select public.checkout($1,'lalamove',$2) as value",[key,day]));
 await db.query("select public.set_cart_item($1,3)",[product]);
 await db.exec("reset role");
 const tables=["products","cart_items","orders","order_items","profiles","payment_settings","order_status_history"];
 const before=new Map<string,unknown[]>();
 for(const table of tables)before.set(table,(await db.query(`select to_jsonb(t) as value from public.${table} t order by to_jsonb(t)::text`)).rows);
 await db.exec(await readFile(new URL("../supabase/migrations/202612050001_product_variants.sql",import.meta.url),"utf8"));
 await t.test("migration preserves every pre-existing value including timestamps",async()=>{
  for(const table of tables){
   const expression=table==="products"?"to_jsonb(t)-'variants'":table==="cart_items"||table==="order_items"?"to_jsonb(t)-'variant_key'":"to_jsonb(t)";
   assert.deepEqual((await db.query(`select ${expression} as value from public.${table} t order by (${expression})::text`)).rows,before.get(table),table);
  }
 });
 const small=crypto.randomUUID(),large=crypto.randomUUID();
 const options=[{id:small,name:"Box of 6",price_centavos:15000},{id:large,name:"Box of 12",price_centavos:28000}];
 await t.test("old product clients and committed checkout retries remain compatible",async()=>{
  await asUser(a);
  assert.equal(await scalar("select public.checkout($1,'jnt',$2) as value",[key,day]),historical);
  assert.equal(await scalar("select public.change_cart_item($1,1,true) as value",[product]),4);
  await db.query("select public.set_cart_item($1,3)",[product]);
 });
 await t.test("admin variants and six photos; invalid options and customer writes rejected",async()=>{
  await asUser(b);assert.equal((await db.query("update public.products set variants=$1 where id=$2 returning id",[JSON.stringify(options),product])).rows.length,0);
  await asUser(admin);
  await db.query("update public.products set variants=$1,image_path='a',image_paths=array['a','b','c','d','e','f'] where id=$2",[JSON.stringify(options),product]);
  await assert.rejects(db.query("update public.products set image_paths=array['a','b','c','d','e','f','g'] where id=$1",[product]),/product_photo_collection/);
  for(const invalid of [[...options,options[0]],[{...options[0],price_centavos:-1}],[{...options[0],price_centavos:1.2}],[{...options[0],name:" "}],[{...options[0],price_centavos:100000001}],[{...options[0],id:"invalid"}],[options[0],{...options[1],name:"BOX OF 6"}]]) {
   await assert.rejects(db.query("update public.products set variants=$1 where id=$2",[JSON.stringify(invalid),product]));
  }
 });
 let placed:string;
 await t.test("old cart needs a choice, variants have separate quantities and authoritative prices",async()=>{
  await asUser(a);
  await assert.rejects(db.query("select public.checkout($1,'lalamove',$2)",[crypto.randomUUID(),day]),/no longer available/);
  await assert.rejects(db.query("select public.set_cart_item($1,1)",[product]),/choose an available option/);
  await db.query("select public.set_cart_item($1,0)",[product]);
  await assert.rejects(db.query("select public.set_cart_item($1,1,false,$2)",[product,crypto.randomUUID()]),/choose an available option/);
  assert.equal(await scalar("select public.change_cart_item($1,2,true,$2) as value",[product,small]),2);
  assert.equal(await scalar("select public.change_cart_item($1,1,true,$2) as value",[product,large]),3);
  await db.query("select public.set_cart_item($1,3,false,$2)",[product,small]);
  await assert.rejects(db.query("select public.set_cart_item($1,99,true,$2)",[product,small]),/up to 99/);
  await asUser(b);assert.equal(await scalar("select count(*)::integer as value from public.cart_items"),0);
  await asUser(admin);await db.query("update public.products set variants=$1 where id=$2",[JSON.stringify([{...options[0],price_centavos:16000},options[1]]),product]);
  await asUser(a);const request=crypto.randomUUID();
  placed=String(await scalar("select public.checkout($1,'jnt',$2) as value",[request,day]));
  assert.equal(await scalar("select total_centavos as value from public.orders where id=$1",[placed]),85900);
  const lines=(await db.query<{title:string;unit_price_centavos:number;quantity:number;item_count:number}>("select title,unit_price_centavos,quantity,item_count from public.order_items where order_id=$1 order by unit_price_centavos",[placed])).rows;
  assert.deepEqual(lines,[{title:"Cookies — Box of 6",unit_price_centavos:16000,quantity:3,item_count:3},{title:"Cookies — Box of 12",unit_price_centavos:28000,quantity:1,item_count:3}]);
  assert.equal(await scalar("select public.checkout($1,'lalamove',$2) as value",[request,day]),placed);
  assert.equal(await scalar("select count(*)::integer as value from public.cart_items"),0);
 });
 await t.test("removed options block stale carts but stay removable; historical orders never change",async()=>{
  await asUser(a);await db.query("select public.set_cart_item($1,1,false,$2)",[product,large]);
  await asUser(admin);await db.query("update public.products set title='New title',variants=$1 where id=$2",[JSON.stringify([options[0]]),product]);
  await asUser(a);
  await assert.rejects(db.query("select public.checkout($1,'lalamove',$2)",[crypto.randomUUID(),day]),/no longer available/);
  await db.query("select public.set_cart_item($1,0,false,$2)",[product,large]);
  assert.equal(await scalar("select title as value from public.order_items where order_id=$1 and variant_key=$2",[placed,large]),"Cookies — Box of 12");
  assert.equal(await scalar("select title as value from public.order_items where order_id=$1",[historical]),"Cookies");
  assert.equal(await scalar("select unit_price_centavos as value from public.order_items where order_id=$1",[historical]),10000);
 });
 await t.test("compatibility checkout also prices variants correctly",async()=>{
  await asUser(a);await db.query("select public.set_cart_item($1,1,false,$2)",[product,small]);
  const legacy=await scalar("select public.checkout($1,'lalamove') as value",[crypto.randomUUID()]);
  assert.equal(await scalar("select total_centavos as value from public.orders where id=$1",[legacy]),15000);
 });

 await t.test("deployed review permissions and seven-argument messages remain compatible",async()=>{
  await db.exec("reset role");await db.query("update public.orders set status='completed' where id=$1",[historical]);
  await asUser(a);
  await assert.rejects(db.query("select public.submit_order_content($1,$2,'review','Good','{}','{}',null)",[historical,crypto.randomUUID()]),/star rating/);
  const entry=crypto.randomUUID();
  await db.query("select public.submit_order_content($1,$2,'review','Lovely cookies','{}','{}',5)",[historical,entry]);
  await db.query("select public.submit_order_content($1,$2,'message','Thank you','{}','{}',null)",[historical,crypto.randomUUID()]);
  assert.equal(await scalar("select rating as value from public.order_reviews where id=$1",[entry]),5);
  assert.equal(await scalar("select count(*)::integer as value from public.published_reviews()"),0);
  await assert.rejects(db.query("select public.set_review_visibility($1,true)",[entry]),/Administrator/);
  await asUser(admin);await db.query("select public.set_review_visibility($1,true)",[entry]);
  await db.exec("reset role;set role anon");
  const published=(await db.query<{overall:string;rating:number}>("select * from public.published_reviews()")).rows;
  assert.equal(published.length,1);assert.equal(published[0].overall,"Lovely cookies");
  assert.equal(published[0].rating,5);assert.ok(!("customer_id" in published[0]));assert.ok(!("item_reviews" in published[0]));
 });
});
