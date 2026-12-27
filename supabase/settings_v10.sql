-- V10: Admin-managed reservations and business WhatsApp. No public table grants.
alter table public.dj_settings add column if not exists whatsapp text not null default '' check (whatsapp='' or whatsapp ~ '^[1-9][0-9]{7,14}$');
alter table public.dj_bookings add column if not exists source text not null default 'web' check(source in ('web','manual'));

create or replace function public.dj_admin_save_booking(p jsonb)
returns public.dj_bookings language plpgsql security invoker set search_path=public as $$
declare b public.dj_bookings; d date; st time; en time; id_now uuid; price integer; creating boolean; revision_now bigint;
begin
 id_now:=(p->>'id')::uuid; creating:=(p->>'create')::boolean;
 d:=(p->>'date')::date; st:=(p->>'start')::time; en:=(p->>'end')::time;
 price:=(p->>'base_cents')::integer;
 if st=en or price is null or price<100 or price>1000000 or p->>'package_id' not in ('music','karaoke','full') then raise exception 'INVALID_STATE'; end if;
 perform pg_advisory_xact_lock(hashtextextended(id_now::text,1));
 select * into b from public.dj_bookings where id=id_now for update;
 if creating and found then
  if b.source='manual' then return b; end if;
  raise exception 'INVALID_STATE';
 end if;
 if not creating and (not found or b.status<>'confirmed' or b.payment_state not in ('paid','due')) then raise exception 'INVALID_STATE'; end if;
 if creating or (d,st,en) is distinct from (b.event_date,b.start_time,b.end_time) then
  if d < (now() at time zone 'Europe/Rome')::date or d > (now() at time zone 'Europe/Rome')::date+730 or (d=(now() at time zone 'Europe/Rome')::date and st <= (now() at time zone 'Europe/Rome')::time) then raise exception 'INVALID_DATE'; end if;
 end if;
 if creating then
  select revision into revision_now from public.dj_settings where singleton=true;
  insert into public.dj_bookings(id,token,code,source,event_date,start_time,end_time,first_name,last_name,email,phone,event_type,guests,venue,address,province,in_bergamo,place_id,songs,notes,package_id,payment,payment_state,status,base_cents,travel_cents,total_cents,price_revision)
  values(id_now,gen_random_uuid(),'DJ-'||upper(substr(replace(id_now::text,'-',''),1,12)),'manual',d,st,en,p->>'first',p->>'last',p->>'email',p->>'phone',p->>'type',(p->>'guests')::integer,p->>'venue',p->>'address','Non indicata',false,'manual:free',p->>'songs',p->>'notes',p->>'package_id','cash','due','confirmed',price,0,price,revision_now)
  returning * into b;
 else
  -- Stripe and previously settled cash amounts must always remain truthful.
  if b.payment_state='paid' and (price is distinct from b.base_cents or p->>'package_id' is distinct from b.package_id) then raise exception 'PAID_LOCKED'; end if;
  update public.dj_bookings set event_date=d,start_time=st,end_time=en,first_name=p->>'first',last_name=p->>'last',email=p->>'email',phone=p->>'phone',event_type=p->>'type',guests=(p->>'guests')::integer,venue=p->>'venue',address=p->>'address',songs=p->>'songs',notes=p->>'notes',package_id=p->>'package_id',base_cents=price,total_cents=price+travel_cents where id=id_now returning * into b;
  delete from public.dj_days where booking_id=id_now;
 end if;
 insert into public.dj_days(day,kind,booking_id) values(d,'booking',id_now);
 if en<st then insert into public.dj_days(day,kind,booking_id) values(d+1,'booking',id_now); end if;
 return b;
exception when unique_violation then raise exception 'DATE_UNAVAILABLE' using errcode='P0001';
end; $$;
revoke all on function public.dj_admin_save_booking(jsonb) from public,anon,authenticated;
grant execute on function public.dj_admin_save_booking(jsonb) to service_role;
create or replace function public.dj_get_config()
returns jsonb language sql stable security invoker set search_path=public as $$
 select jsonb_build_object('revision',s.revision,'accepting_bookings',s.accepting_bookings,
  'travel_enabled',s.travel_enabled,'travel_cents',s.travel_cents,'cash_enabled',s.cash_enabled,
  'stripe_enabled',s.stripe_enabled,'booking_notice',s.booking_notice,'whatsapp',s.whatsapp,
  'packages',(select jsonb_agg(jsonb_build_object('id',p.id,'price_cents',p.price_cents,'enabled',p.enabled)
   order by case p.id when 'music' then 1 when 'karaoke' then 2 else 3 end) from public.dj_packages p))
 from public.dj_settings s where s.singleton=true;
$$;
create or replace function public.dj_update_config(p jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare s public.dj_settings; item jsonb; accepting boolean; cash boolean; stripe boolean;
begin
 select * into s from public.dj_settings where singleton=true for update;
 if (p->>'revision')::bigint is distinct from s.revision then raise exception 'CONFIG_CHANGED'; end if;
 if jsonb_typeof(p->'packages') is distinct from 'array' or jsonb_array_length(p->'packages')<>3 then raise exception 'INVALID_SETTINGS'; end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p->'packages'))<>3 then raise exception 'INVALID_SETTINGS'; end if;
 accepting:=(p->>'accepting_bookings')::boolean;
 cash:=(p->>'cash_enabled')::boolean;
 stripe:=(p->>'stripe_enabled')::boolean;
 if accepting is null or cash is null or stripe is null or (p->>'travel_enabled') is null or (p->>'travel_cents') is null then raise exception 'INVALID_SETTINGS'; end if;
 if accepting and not(cash or stripe) then raise exception 'INVALID_SETTINGS'; end if;
 if accepting and not exists(select 1 from jsonb_array_elements(p->'packages') where (value->>'enabled')::boolean=true) then raise exception 'INVALID_SETTINGS'; end if;
 for item in select value from jsonb_array_elements(p->'packages') loop
  if coalesce(item->>'id','') not in ('music','karaoke','full') or (item->>'enabled') is null or (item->>'price_cents') is null then raise exception 'INVALID_SETTINGS'; end if;
  update public.dj_packages set price_cents=(item->>'price_cents')::integer,enabled=(item->>'enabled')::boolean where id=item->>'id';
 end loop;
 update public.dj_settings set accepting_bookings=accepting,cash_enabled=cash,stripe_enabled=stripe,
  travel_enabled=(p->>'travel_enabled')::boolean,travel_cents=(p->>'travel_cents')::integer,
  booking_notice=coalesce(p->>'booking_notice',''),whatsapp=coalesce(p->>'whatsapp',s.whatsapp),revision=revision+1,updated_at=now() where singleton=true;
 return public.dj_get_config();
end; $$;
