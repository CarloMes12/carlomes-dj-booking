-- Reserve both calendar dates whenever the finish time belongs to the following day.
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
 if en<st then insert into public.dj_days(day,kind,booking_id) values(d+1,'booking',b.id); end if;
 return b;
exception when unique_violation then raise exception 'DATE_UNAVAILABLE' using errcode='P0001';
end; $$;

