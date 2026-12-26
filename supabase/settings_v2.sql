-- DJ Manager V2 — apply AFTER schema.sql. All existing bookings and date blocks are preserved.
begin;
create table if not exists public.dj_settings (
 singleton boolean primary key default true check(singleton),
 revision bigint not null default 1,
 accepting_bookings boolean not null default true,
 travel_enabled boolean not null default true,
 travel_cents integer not null default 2000 check(travel_cents between 0 and 1000000),
 cash_enabled boolean not null default true,
 stripe_enabled boolean not null default true,
 booking_notice text not null default '' check(length(booking_notice)<=240),
 updated_at timestamptz not null default now()
);
create table if not exists public.dj_packages (
 id text primary key check(id in ('music','karaoke','full')),
 price_cents integer not null check(price_cents between 100 and 1000000),
 enabled boolean not null default true
);
insert into public.dj_settings(singleton) values(true) on conflict do nothing;
insert into public.dj_packages(id,price_cents) values('music',5000),('karaoke',10000),('full',15000) on conflict do nothing;
alter table public.dj_settings enable row level security;
alter table public.dj_packages enable row level security;
revoke all on public.dj_settings,public.dj_packages from public,anon,authenticated;
grant select,insert,update,delete on public.dj_settings,public.dj_packages to service_role;
-- Convert generated amounts to immutable per-booking snapshots, keeping existing amounts.
alter table public.dj_bookings alter column base_cents drop expression;
alter table public.dj_bookings alter column travel_cents drop expression;
alter table public.dj_bookings alter column total_cents drop expression;
alter table public.dj_bookings alter column base_cents set not null;
alter table public.dj_bookings alter column travel_cents set not null;
alter table public.dj_bookings alter column total_cents set not null;
alter table public.dj_bookings add constraint dj_booking_amounts_check check(base_cents>=100 and travel_cents>=0 and total_cents=base_cents+travel_cents);
alter table public.dj_bookings add column price_revision bigint not null default 1;
alter table public.dj_bookings add column admin_note text not null default '' check(length(admin_note)<=2000);
alter table public.dj_bookings add column event_state text not null default 'new' check(event_state in ('new','ready','completed'));
create or replace function public.dj_get_config()
returns jsonb language sql stable security invoker set search_path=public as $$
 select jsonb_build_object('revision',s.revision,'accepting_bookings',s.accepting_bookings,
  'travel_enabled',s.travel_enabled,'travel_cents',s.travel_cents,'cash_enabled',s.cash_enabled,
  'stripe_enabled',s.stripe_enabled,'booking_notice',s.booking_notice,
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
  booking_notice=coalesce(p->>'booking_notice',''),revision=revision+1,updated_at=now() where singleton=true;
 return public.dj_get_config();
end; $$;
create or replace function public.dj_admin_details(p_id uuid,p_state text,p_note text)
returns void language plpgsql security invoker set search_path=public as $$
begin
 if p_state not in ('new','ready','completed') or p_state is null or length(coalesce(p_note,''))>2000 then raise exception 'INVALID_STATE'; end if;
 update public.dj_bookings set event_state=p_state,admin_note=coalesce(p_note,'') where id=p_id;
 if not found then raise exception 'INVALID_STATE'; end if;
end; $$;
create or replace function public.dj_reserve(p jsonb)
returns public.dj_bookings
language plpgsql security invoker set search_path=public as $$
declare b public.dj_bookings; d date; st time; en time; t uuid; id_now uuid; settings public.dj_settings; package public.dj_packages; base_price integer; trip integer;
begin
 t := (p->>'token')::uuid;
 -- Serialize identical submission tokens. A retry retrieves precisely the original booking.
 perform pg_advisory_xact_lock(hashtextextended(t::text,0));
 select * into b from public.dj_bookings where token=t;
 if found then return b; end if;
 select * into settings from public.dj_settings where singleton=true for share;
 select * into package from public.dj_packages where id=p->>'package_id';
 if (p->>'price_revision')::bigint is distinct from settings.revision then raise exception 'PRICE_CHANGED'; end if;
 if not settings.accepting_bookings or not found or not package.enabled
  or (p->>'payment'='cash' and not settings.cash_enabled)
  or (p->>'payment'='stripe' and not settings.stripe_enabled) then raise exception 'BOOKING_DISABLED'; end if;
 base_price:=package.price_cents;
 trip:=case when settings.travel_enabled and not (p->>'in_bergamo')::boolean then settings.travel_cents else 0 end;
 if (p->>'expected_total_cents')::integer is distinct from base_price+trip then raise exception 'PRICE_CHANGED'; end if;
 d := (p->>'date')::date; st := (p->>'start')::time; en := (p->>'end')::time;
 if d < (now() at time zone 'Europe/Rome')::date
 or d > (now() at time zone 'Europe/Rome')::date+730
 or (d = (now() at time zone 'Europe/Rome')::date and st <= (now() at time zone 'Europe/Rome')::time)
 or st=en then raise exception 'INVALID_DATE'; end if;
 id_now := (p->>'id')::uuid;
 insert into public.dj_bookings(id,token,code,event_date,start_time,end_time,first_name,last_name,email,phone,event_type,guests,venue,address,province,in_bergamo,place_id,songs,notes,package_id,payment,payment_state,status,stripe_mode,stripe_session_id,base_cents,travel_cents,total_cents,price_revision)
 values(id_now,t,'DJ-'||upper(substr(replace(id_now::text,'-',''),1,12)),d,st,en,p->>'first',p->>'last',p->>'email',p->>'phone',p->>'type',(p->>'guests')::integer,
 coalesce(p->>'venue',''),p->>'address',p->>'province',(p->>'in_bergamo')::boolean,p->>'place_id',coalesce(p->>'songs',''),coalesce(p->>'notes',''),p->>'package_id',p->>'payment',
 case when p->>'payment'='cash' then 'due' else 'pending' end,
 case when p->>'payment'='cash' then 'confirmed' else 'awaiting_payment' end,p->>'stripe_mode',p->>'stripe_session_id',base_price,trip,base_price+trip,settings.revision) returning * into b;
 insert into public.dj_days(day,kind,booking_id) values(d,'booking',b.id);
 if en<st and en<>time '00:00' then insert into public.dj_days(day,kind,booking_id) values(d+1,'booking',b.id); end if;
 return b;
exception when unique_violation then raise exception 'DATE_UNAVAILABLE' using errcode='P0001';
end; $$;

revoke all on function public.dj_get_config(),public.dj_update_config(jsonb),public.dj_admin_details(uuid,text,text) from public,anon,authenticated;
grant execute on function public.dj_get_config(),public.dj_update_config(jsonb),public.dj_admin_details(uuid,text,text) to service_role;
revoke all on function public.dj_reserve(jsonb) from public,anon,authenticated;
grant execute on function public.dj_reserve(jsonb) to service_role;
commit;
