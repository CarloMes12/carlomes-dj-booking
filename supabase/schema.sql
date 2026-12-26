-- Carlo.Mes DJ Booking — execute once in the new Supabase project's SQL Editor.
-- No public table access. All data access is mediated by authenticated/validated Edge Functions.
begin;
create table if not exists public.dj_admins (
 user_id uuid primary key references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
create table if not exists public.dj_bookings (
 id uuid primary key default gen_random_uuid(),
 token uuid unique not null,
 code text unique not null,
 created_at timestamptz not null default now(),
 event_date date not null, start_time time not null, end_time time not null,
 end_next_day boolean generated always as (end_time < start_time) stored,
 first_name text not null check(length(first_name) between 1 and 70),
 last_name text not null check(length(last_name) between 1 and 70),
 email text not null check(length(email) between 3 and 254),
 phone text not null check(length(phone) between 6 and 32),
 event_type text not null check(length(event_type) between 1 and 100),
 guests integer check(guests is null or guests between 1 and 10000),
 venue text not null default '' check(length(venue)<=120),
 address text not null check(length(address) between 3 and 300),
 province text not null check(length(province) between 1 and 120),
 in_bergamo boolean not null,
 place_id text not null check(length(place_id) between 1 and 250),
 songs text not null default '' check(length(songs)<=1000),
 notes text not null default '' check(length(notes)<=1000),
 package_id text not null check(package_id in ('music','karaoke','full')),
 base_cents integer generated always as (case package_id when 'music' then 5000 when 'karaoke' then 10000 when 'full' then 15000 end) stored,
 travel_cents integer generated always as (case when in_bergamo then 0 else 2000 end) stored,
 total_cents integer generated always as ((case package_id when 'music' then 5000 when 'karaoke' then 10000 when 'full' then 15000 end)+(case when in_bergamo then 0 else 2000 end)) stored,
 payment text not null check(payment in ('cash','stripe')),
 payment_state text not null check(payment_state in ('due','pending','paid','test_paid','failed')),
 status text not null check(status in ('confirmed','awaiting_payment','processing','payment_failed','cancelled')),
 stripe_mode text check(stripe_mode in ('test','live')),
 stripe_session_id text unique,
 paid_at timestamptz,
 check(start_time<>end_time),
 check((payment='cash' and stripe_mode is null) or (payment='stripe' and stripe_mode is not null))
);
create table if not exists public.dj_days (
 day date primary key,
 kind text not null check(kind in ('manual','booking')),
 booking_id uuid references public.dj_bookings(id) on delete restrict,
 reason text not null default '' check(length(reason)<=150),
 created_at timestamptz not null default now(),
 check((kind='manual' and booking_id is null) or (kind='booking' and booking_id is not null))
);
create index if not exists dj_days_booking_idx on public.dj_days(booking_id);
create index if not exists dj_bookings_date_idx on public.dj_bookings(event_date);
create table if not exists public.dj_checkout_attempts (
 token uuid primary key, booking_id uuid unique not null,
 checkout_params jsonb not null, stripe_session_id text unique,
 created_at timestamptz not null default now()
);
create table if not exists public.dj_stripe_events (
 event_id text primary key, created_at timestamptz not null default now()
);
create table if not exists public.dj_rate_limits (
 fingerprint text not null, action text not null, window_start bigint not null,
 count integer not null check(count>0),
 primary key(fingerprint,action,window_start)
);
alter table public.dj_admins enable row level security;
alter table public.dj_bookings enable row level security;
alter table public.dj_days enable row level security;
alter table public.dj_stripe_events enable row level security;
alter table public.dj_checkout_attempts enable row level security;
alter table public.dj_rate_limits enable row level security;
revoke all on public.dj_admins,public.dj_bookings,public.dj_days,public.dj_stripe_events,public.dj_checkout_attempts,public.dj_rate_limits from public,anon,authenticated;
grant select,insert,update,delete on public.dj_admins,public.dj_bookings,public.dj_days,public.dj_stripe_events,public.dj_checkout_attempts,public.dj_rate_limits to service_role;
-- Both manual and automatic holds use the same primary key: duplicate day allocation
-- throws, rolling back the whole booking. A night crossing midnight also reserves the next
-- day (except when it ends exactly at midnight).
create or replace function public.dj_reserve(p jsonb)
returns public.dj_bookings
language plpgsql security invoker set search_path=public as $$
declare b public.dj_bookings; d date; st time; en time; t uuid; id_now uuid;
begin
 t := (p->>'token')::uuid;
 -- Serialize identical submission tokens. A retry retrieves precisely the original booking.
 perform pg_advisory_xact_lock(hashtextextended(t::text,0));
 select * into b from public.dj_bookings where token=t;
 if found then return b; end if;
 d := (p->>'date')::date; st := (p->>'start')::time; en := (p->>'end')::time;
 if d < (now() at time zone 'Europe/Rome')::date
 or d > (now() at time zone 'Europe/Rome')::date+730
 or (d = (now() at time zone 'Europe/Rome')::date and st <= (now() at time zone 'Europe/Rome')::time)
 or st=en then raise exception 'INVALID_DATE'; end if;
 id_now := (p->>'id')::uuid;
 insert into public.dj_bookings(id,token,code,event_date,start_time,end_time,first_name,last_name,email,phone,event_type,guests,venue,address,province,in_bergamo,place_id,songs,notes,package_id,payment,payment_state,status,stripe_mode,stripe_session_id)
 values(id_now,t,'DJ-'||upper(substr(replace(id_now::text,'-',''),1,12)),d,st,en,p->>'first',p->>'last',p->>'email',p->>'phone',p->>'type',(p->>'guests')::integer,
 coalesce(p->>'venue',''),p->>'address',p->>'province',(p->>'in_bergamo')::boolean,p->>'place_id',coalesce(p->>'songs',''),coalesce(p->>'notes',''),p->>'package_id',p->>'payment',
 case when p->>'payment'='cash' then 'due' else 'pending' end,
 case when p->>'payment'='cash' then 'confirmed' else 'awaiting_payment' end,p->>'stripe_mode',p->>'stripe_session_id') returning * into b;
 insert into public.dj_days(day,kind,booking_id) values(d,'booking',b.id);
 if en<st and en<>time '00:00' then insert into public.dj_days(day,kind,booking_id) values(d+1,'booking',b.id); end if;
 return b;
exception when unique_violation then raise exception 'DATE_UNAVAILABLE' using errcode='P0001';
end; $$;
-- Durable checkout attempt, independent of the unique date hold until the session exists.
create or replace function public.dj_checkout_prepare(p_token uuid,p_id uuid,p_params jsonb)
returns public.dj_checkout_attempts language plpgsql security invoker set search_path=public as $$
declare a public.dj_checkout_attempts;
begin
 insert into public.dj_checkout_attempts(token,booking_id,checkout_params)
 values(p_token,p_id,p_params) on conflict(token) do nothing;
 select * into a from public.dj_checkout_attempts where token=p_token;
 if a.booking_id<>p_id or a.checkout_params<>p_params then raise exception 'CHECKOUT_CHANGED'; end if;
 return a;
end; $$;
-- Server-only, row-based rate control per hashed network fingerprint.
create or replace function public.dj_rate(p_fingerprint text,p_action text,p_limit integer,p_seconds integer)
returns boolean language plpgsql security invoker set search_path=public as $$
declare w bigint; n integer;
begin
 w := floor(extract(epoch from now()) / p_seconds);
 insert into public.dj_rate_limits(fingerprint,action,window_start,count) values(p_fingerprint,p_action,w,1)
 on conflict(fingerprint,action,window_start) do update set count=public.dj_rate_limits.count+1 returning count into n;
 return n<=p_limit;
end; $$;
create or replace function public.dj_admin_action(p_action text,p_day date default null,p_reason text default '',p_id uuid default null)
returns void language plpgsql security invoker set search_path=public as $$
declare b public.dj_bookings;
begin
 if p_action='block' then
 if p_day < (now() at time zone 'Europe/Rome')::date then raise exception 'INVALID_DATE'; end if;
 insert into public.dj_days(day,kind,reason) values(p_day,'manual',coalesce(p_reason,''));
 elsif p_action='unblock' then
 delete from public.dj_days where day=p_day and kind='manual';
 elsif p_action in ('paid','cancel') then
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.payment<>'cash' or b.status<>'confirmed' or b.payment_state<>'due' then raise exception 'INVALID_STATE'; end if;
 if p_action='paid' then update public.dj_bookings set payment_state='paid',paid_at=now() where id=p_id;
 else update public.dj_bookings set status='cancelled',payment_state='failed' where id=p_id;
 delete from public.dj_days where booking_id=p_id; end if;
 else raise exception 'INVALID_ACTION'; end if;
end; $$;
-- Stripe calls this only after signature verification. Idempotent events and strict amount/mode checks.
create or replace function public.dj_stripe_event(p_event text,p_type text,p_id uuid,p_session text,p_total integer,p_currency text,p_live boolean,p_paid boolean)
returns void language plpgsql security invoker set search_path=public as $$
declare b public.dj_bookings;
begin
 insert into public.dj_stripe_events(event_id) values(p_event) on conflict do nothing;
 if not found then return; end if;
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.payment<>'stripe' or b.total_cents<>p_total or p_currency<>'eur'
 or (b.stripe_mode='live')<>p_live or (b.stripe_session_id is not null and b.stripe_session_id<>p_session)
 then raise exception 'STRIPE_MISMATCH'; end if;
 update public.dj_bookings set stripe_session_id=p_session where id=b.id;
 if b.status='confirmed' then return; end if; -- Never downgrade a paid event.
 if p_type in ('checkout.session.completed','checkout.session.async_payment_succeeded') and p_paid then
 if b.status not in ('awaiting_payment','processing') or not exists(select 1 from public.dj_days where booking_id=b.id and day=b.event_date) then raise exception 'PAYMENT_NEEDS_REVIEW'; end if;
 update public.dj_bookings set status='confirmed',payment_state=case when p_live then 'paid' else 'test_paid' end,paid_at=now() where id=b.id;
 elsif p_type='checkout.session.completed' then
 if b.status='awaiting_payment' then update public.dj_bookings set status='processing' where id=b.id; end if;
 elsif p_type in ('checkout.session.expired','checkout.session.async_payment_failed') then
 if b.status in ('awaiting_payment','processing') then
 update public.dj_bookings set status='payment_failed',payment_state='failed' where id=b.id;
 delete from public.dj_days where booking_id=b.id;
 end if;
 end if;
end; $$;
revoke all on function public.dj_reserve(jsonb),public.dj_rate(text,text,integer,integer),public.dj_checkout_prepare(uuid,uuid,jsonb),public.dj_admin_action(text,date,text,uuid),public.dj_stripe_event(text,text,uuid,text,integer,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.dj_reserve(jsonb),public.dj_rate(text,text,integer,integer),public.dj_checkout_prepare(uuid,uuid,jsonb),public.dj_admin_action(text,date,text,uuid),public.dj_stripe_event(text,text,uuid,text,integer,text,boolean,boolean) to service_role;
commit;
-- Then, create an email/password user in Authentication > Users.
-- In SQL Editor, replace the example address with the actual admin account:
-- insert into public.dj_admins(user_id) select id from auth.users where email='admin@example.com' on conflict do nothing;
