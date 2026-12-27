-- V14 customer portal (read-only), booking terms, refunds and delivery status.
alter table public.dj_settings add column cancellation_terms text not null default 'Annullamento richiesto dal cliente: con almeno 48 ore di anticipo rispetto all’inizio della festa, rimborso integrale di quanto pagato; da 24 ore a meno di 48 ore prima, rimborso dell’importo pagato meno una trattenuta massima di 20 €; a meno di 24 ore dall’inizio, nessun rimborso ordinario. La trattenuta non supera mai l’importo effettivamente pagato. Contattaci per richiedere l’annullamento. Sono fatti salvi i diritti inderogabili del consumatore; gli annullamenti da parte dell’organizzatore sono gestiti separatamente.' check(length(cancellation_terms) between 20 and 2500);
alter table public.dj_bookings add column portal_token uuid not null default gen_random_uuid() unique,
 add column accepted_terms text not null default '',
 add column terms_accepted_at timestamptz,
 add column refunded_cents integer not null default 0 check(refunded_cents>=0),
 add column refund_pending_cents integer not null default 0 check(refund_pending_cents>=0),
 add column refund_checked_at timestamptz;
create function public.dj_portal_rotate() returns trigger language plpgsql set search_path='' as $$
begin
 if new.email is distinct from old.email then new.portal_token:=gen_random_uuid(); end if;
 return new;
end $$;
create trigger dj_portal_rotate before update of email on public.dj_bookings for each row execute function public.dj_portal_rotate();
CREATE OR REPLACE FUNCTION public.dj_get_config()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
 select jsonb_build_object('revision',s.revision,'accepting_bookings',s.accepting_bookings,
  'travel_enabled',s.travel_enabled,'travel_cents',s.travel_cents,'cash_enabled',s.cash_enabled,
  'stripe_enabled',s.stripe_enabled,'booking_notice',s.booking_notice,'whatsapp',s.whatsapp,'cancellation_terms',s.cancellation_terms,
  'packages',(select jsonb_agg(jsonb_build_object('id',p.id,'price_cents',p.price_cents,'enabled',p.enabled)
   order by case p.id when 'music' then 1 when 'karaoke' then 2 else 3 end) from public.dj_packages p))
 from public.dj_settings s where s.singleton=true;
$function$;
CREATE OR REPLACE FUNCTION public.dj_update_config(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare s public.dj_settings; item jsonb; accepting boolean; cash boolean; stripe boolean;
begin
 select * into s from public.dj_settings where singleton=true for update;
 if (p->>'revision')::bigint is distinct from s.revision then raise exception 'CONFIG_CHANGED'; end if;
 if jsonb_typeof(p->'packages') is distinct from 'array' or jsonb_array_length(p->'packages')<>3 then raise exception 'INVALID_SETTINGS'; end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p->'packages'))<>3 then raise exception 'INVALID_SETTINGS'; end if;
 if p ? 'cancellation_terms' and (length(trim(coalesce(p->>'cancellation_terms','')))<20 or length(p->>'cancellation_terms')>2500) then raise exception 'INVALID_SETTINGS'; end if;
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
  booking_notice=coalesce(p->>'booking_notice',''),whatsapp=coalesce(p->>'whatsapp',s.whatsapp),cancellation_terms=coalesce(trim(p->>'cancellation_terms'),s.cancellation_terms),revision=revision+1,updated_at=now() where singleton=true;
 return public.dj_get_config();
end; $function$;
CREATE OR REPLACE FUNCTION public.dj_reserve(p jsonb)
 RETURNS dj_bookings
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
 if p->>'accept_terms' is distinct from 'true' then raise exception 'TERMS_REQUIRED'; end if;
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
 insert into public.dj_bookings(id,token,code,event_date,start_time,end_time,first_name,last_name,email,phone,event_type,guests,venue,address,province,in_bergamo,place_id,songs,notes,package_id,payment,payment_state,status,stripe_mode,stripe_session_id,base_cents,travel_cents,total_cents,price_revision,accepted_terms,terms_accepted_at)
 values(id_now,t,'DJ-'||upper(substr(replace(id_now::text,'-',''),1,12)),d,st,en,p->>'first',p->>'last',p->>'email',p->>'phone',p->>'type',(p->>'guests')::integer,
 coalesce(p->>'venue',''),p->>'address',p->>'province',(p->>'in_bergamo')::boolean,p->>'place_id',coalesce(p->>'songs',''),coalesce(p->>'notes',''),p->>'package_id',p->>'payment',
 case when p->>'payment'='cash' then 'due' else 'pending' end,
 case when p->>'payment'='cash' then 'confirmed' else 'awaiting_payment' end,p->>'stripe_mode',p->>'stripe_session_id',base_price,trip,base_price+trip,settings.revision,settings.cancellation_terms,now()) returning * into b;
 insert into public.dj_days(day,kind,booking_id) values(d,'booking',b.id);
 if en<st then insert into public.dj_days(day,kind,booking_id) values(d+1,'booking',b.id); end if;
 return b;
exception when unique_violation then raise exception 'DATE_UNAVAILABLE' using errcode='P0001';
end; $function$;
create table public.dj_booking_refunds(
 id text primary key, booking_id uuid not null references public.dj_bookings(id),
 source text not null check(source in ('stripe','cash')), amount_cents integer not null check(amount_cents>0),
 status text not null check(status in ('succeeded','pending','requires_action','failed','canceled')),
 occurred_at timestamptz not null, recorded_at timestamptz not null default now(), note text not null default ''
);
alter table public.dj_booking_refunds enable row level security;
revoke all on public.dj_booking_refunds from public,anon,authenticated;
grant select,insert,update,delete on public.dj_booking_refunds to service_role;
create index dj_refunds_booking_idx on public.dj_booking_refunds(booking_id);
create function public.dj_refund_record(p_id uuid,p_source text,p_items jsonb) returns void language plpgsql set search_path='' as $$
declare b public.dj_bookings; it jsonb; succeeded bigint; pending bigint; old public.dj_booking_refunds;
begin
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.payment_state<>'paid' or b.paid_cents<=0 or p_source is distinct from b.payment or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>500 then raise exception 'INVALID_REFUND'; end if;
 if p_source='stripe' then delete from public.dj_booking_refunds where booking_id=p_id and source='stripe';
 elsif p_source<>'cash' or jsonb_array_length(p_items)<>1 then raise exception 'INVALID_REFUND'; end if;
 for it in select value from jsonb_array_elements(p_items) loop
  if p_source='cash' and (it->>'status' is distinct from 'succeeded' or it->>'id' not like 'cash-%') then raise exception 'INVALID_REFUND'; end if;
  if p_source='stripe' and it->>'id' not like 're_%' then raise exception 'INVALID_REFUND'; end if;
  if p_source='cash' then
   select * into old from public.dj_booking_refunds where id=it->>'id';
   if found then
    if old.booking_id<>p_id or old.amount_cents<>(it->>'amount_cents')::integer then raise exception 'INVALID_REFUND'; end if;
    continue;
   end if;
  end if;
  insert into public.dj_booking_refunds(id,booking_id,source,amount_cents,status,occurred_at,note)
  values(it->>'id',p_id,p_source,(it->>'amount_cents')::integer,it->>'status',(it->>'occurred_at')::timestamptz,left(coalesce(it->>'note',''),300));
 end loop;
 select coalesce(sum(amount_cents) filter(where status='succeeded'),0),coalesce(sum(amount_cents) filter(where status in ('pending','requires_action')),0)
 into succeeded,pending from public.dj_booking_refunds where booking_id=p_id;
 if succeeded+pending>b.paid_cents then raise exception 'INVALID_REFUND'; end if;
 update public.dj_bookings set refunded_cents=succeeded,refund_pending_cents=pending,refund_checked_at=now() where id=p_id;
end $$;
alter table public.dj_email_jobs add column delivery_status text check(delivery_status in ('sent','delivered','delivery_delayed','bounced','failed','suppressed','complained')),
 add column delivery_checked_at timestamptz, add column delivery_event_at timestamptz;
alter table public.dj_email_config add column delivery_mode text not null default 'unknown' check(delivery_mode in ('unknown','polling','webhook_required','webhook'));
grant update on public.dj_email_config to service_role;
create table public.dj_delivery_events(
 provider_id text primary key, delivery_status text not null check(delivery_status in ('sent','delivered','delivery_delayed','bounced','failed','suppressed','complained')), observed_at timestamptz not null
);
alter table public.dj_delivery_events enable row level security;
revoke all on public.dj_delivery_events from public,anon,authenticated;
grant select,insert,update on public.dj_delivery_events to service_role;
create index dj_email_provider_idx on public.dj_email_jobs(provider_id) where provider_id is not null;
create function public.dj_delivery_event(p_id text,p_status text,p_at timestamptz) returns void language plpgsql set search_path='' as $$
begin
 insert into public.dj_delivery_events values(p_id,p_status,p_at) on conflict(provider_id) do update set delivery_status=excluded.delivery_status,observed_at=excluded.observed_at where excluded.observed_at>=dj_delivery_events.observed_at;
 update public.dj_email_jobs j set delivery_status=e.delivery_status,delivery_checked_at=now(),delivery_event_at=e.observed_at from public.dj_delivery_events e where j.provider_id=p_id and e.provider_id=p_id and (j.delivery_event_at is null or e.observed_at>=j.delivery_event_at);
end $$;
create function public.dj_delivery_attach() returns trigger language plpgsql set search_path='' as $$
declare e public.dj_delivery_events;
begin
 if new.provider_id is not null and new.provider_id is distinct from old.provider_id then
  select * into e from public.dj_delivery_events where provider_id=new.provider_id;
  if found then new.delivery_status:=e.delivery_status;new.delivery_checked_at:=now();new.delivery_event_at:=e.observed_at; end if;
 end if;
 return new;
end $$;
create trigger dj_delivery_attach before update of provider_id on public.dj_email_jobs for each row execute function public.dj_delivery_attach();
revoke all on function public.dj_portal_rotate(),public.dj_refund_record(uuid,text,jsonb),public.dj_delivery_event(text,text,timestamptz),public.dj_delivery_attach(),public.dj_get_config(),public.dj_update_config(jsonb),public.dj_reserve(jsonb) from public,anon,authenticated;
grant execute on function public.dj_portal_rotate(),public.dj_refund_record(uuid,text,jsonb),public.dj_delivery_event(text,text,timestamptz),public.dj_delivery_attach(),public.dj_get_config(),public.dj_update_config(jsonb),public.dj_reserve(jsonb) to service_role;

