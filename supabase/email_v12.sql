-- Booking notifications; never expose the queue or worker secret to public clients.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create table public.dj_email_config (
  singleton boolean primary key default true check(singleton),
  enabled_at timestamptz not null default now()
);
insert into public.dj_email_config(singleton) values(true);
alter table public.dj_email_config enable row level security;
revoke all on public.dj_email_config from public, anon, authenticated;
grant select on public.dj_email_config to service_role;

create table public.dj_email_jobs (
 id uuid primary key default gen_random_uuid(),
 booking_id uuid references public.dj_bookings(id) on delete set null,
 event_key text not null,
 kind text not null check(kind in ('confirmation','payment','modified','cancelled','reminder7','reminder48','reminder24','resend','test')),
 audience text not null check(audience in ('customer','admin')),
 payload jsonb not null,
 status text not null default 'queued' check(status in ('queued','sending','sent','failed','skipped')),
 attempts integer not null default 0,
 created_at timestamptz not null default now(),
 available_at timestamptz not null default now(),
 lease_until timestamptz,
 claim_token uuid,
 sent_at timestamptz,
 provider_id text,
 last_error text,
 unique(event_key,audience)
);
alter table public.dj_email_jobs enable row level security;
revoke all on public.dj_email_jobs from public,anon,authenticated;
grant select,insert,update on public.dj_email_jobs to service_role;
create index dj_email_jobs_pending on public.dj_email_jobs(available_at,created_at) where status in ('queued','sending');
create index dj_email_jobs_booking on public.dj_email_jobs(booking_id,created_at desc);

create function public.dj_email_snapshot(b public.dj_bookings) returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',b.id,'code',b.code,'event_date',b.event_date,'start_time',b.start_time,'end_time',b.end_time,
 'end_next_day',b.end_next_day,'first_name',b.first_name,'last_name',b.last_name,'email',b.email,'phone',b.phone,
 'event_type',b.event_type,'guests',b.guests,'venue',b.venue,'address',b.address,'songs',b.songs,'notes',b.notes,
 'package_id',b.package_id,'base_cents',b.base_cents,'travel_cents',b.travel_cents,'total_cents',b.total_cents,
 'discount_cents',b.discount_cents,'paid_cents',b.paid_cents,'payment',b.payment,'payment_state',b.payment_state,'status',b.status)
$$;
revoke all on function public.dj_email_snapshot(public.dj_bookings) from public,anon,authenticated;
grant execute on function public.dj_email_snapshot(public.dj_bookings) to service_role;

create function public.dj_email_enqueue(b public.dj_bookings, k text, e text, audiences text[]) returns void
language sql security invoker set search_path='' as $$
 insert into public.dj_email_jobs(booking_id,event_key,kind,audience,payload)
 select b.id,e,k,a,public.dj_email_snapshot(b) from unnest(audiences) a
 on conflict(event_key,audience) do nothing;
$$;
revoke all on function public.dj_email_enqueue(public.dj_bookings,text,text,text[]) from public,anon,authenticated;
grant execute on function public.dj_email_enqueue(public.dj_bookings,text,text,text[]) to service_role;

create function public.dj_email_on_booking() returns trigger
language plpgsql security invoker set search_path='' as $$
declare prev_confirmed boolean:=false; prev_paid boolean:=false; base text:=new.id::text;
begin
 if tg_op='UPDATE' then
   prev_confirmed:=old.status='confirmed' and old.payment_state in ('due','paid');
   prev_paid:=old.payment_state='paid' and old.status='confirmed';
 end if;
 if new.status='confirmed' and new.payment_state in ('due','paid') then
   if not prev_confirmed then
     perform public.dj_email_enqueue(new,'confirmation',base||':confirm',array['customer','admin']);
   elsif tg_op='UPDATE' and
    (new.event_date,new.start_time,new.end_time,new.first_name,new.last_name,new.email,new.phone,new.event_type,new.guests,new.venue,new.address,new.songs,new.notes,new.package_id,new.total_cents)
     is distinct from
    (old.event_date,old.start_time,old.end_time,old.first_name,old.last_name,old.email,old.phone,old.event_type,old.guests,old.venue,old.address,old.songs,old.notes,old.package_id,old.total_cents) then
     perform public.dj_email_enqueue(new,'modified',base||':modify:'||gen_random_uuid()::text,array['customer','admin']);
   end if;
   if new.payment_state='paid' and not prev_paid then
     perform public.dj_email_enqueue(new,'payment',base||':paid',array['customer','admin']);
   end if;
 elsif prev_confirmed and new.status='cancelled' then
   perform public.dj_email_enqueue(new,'cancelled',base||':cancel:'||gen_random_uuid()::text,array['customer','admin']);
 end if;
 return new;
exception when others then
 -- Booking transactions and Stripe reconciliation must never depend on email.
 raise warning 'DJ mail enqueue failed (SQLSTATE %)',SQLSTATE;
 return new;
end $$;
revoke all on function public.dj_email_on_booking() from public,anon,authenticated;
grant execute on function public.dj_email_on_booking() to service_role;
create trigger dj_email_after_booking after insert or update on public.dj_bookings
 for each row execute function public.dj_email_on_booking();

-- Random dedicated credential held only in Vault. Never send a service-role key over pg_net.
do $$ begin
 if not exists(select 1 from vault.secrets where name='dj_email_worker_v12') then
   perform vault.create_secret(gen_random_uuid()::text||gen_random_uuid()::text,'dj_email_worker_v12','DJ mail scheduler credential');
 end if;
end $$;

create function public.dj_email_claim(p_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare worker_key text; result jsonb;
begin
 select decrypted_secret into worker_key from vault.decrypted_secrets where name='dj_email_worker_v12';
 if worker_key is null or p_key is distinct from worker_key then return null; end if;
 -- Reminders for real, confirmed upcoming events, at the local start time.
 -- No backfill of messages predating activation; allow recovery after a short outage.
 insert into public.dj_email_jobs(booking_id,event_key,kind,audience,payload)
 select b.id,b.id::text||':'||r.kind||':'||b.event_date::text||':'||b.start_time::text,r.kind,r.audience,public.dj_email_snapshot(b)
 from public.dj_bookings b cross join public.dj_email_config c
 cross join lateral (values
 ('reminder7','customer',((b.event_date-7)+b.start_time) at time zone 'Europe/Rome'),
 ('reminder48','admin',((b.event_date+b.start_time) at time zone 'Europe/Rome')-interval '48 hours'),
 ('reminder24','customer',((b.event_date+b.start_time) at time zone 'Europe/Rome')-interval '24 hours')
 ) r(kind,audience,due)
 where b.status='confirmed' and b.payment_state in ('due','paid') and b.event_state<>'completed'
 and ((b.event_date+b.start_time) at time zone 'Europe/Rome')>now()
 and r.due>=c.enabled_at and r.due>=b.created_at and r.due<=now() and r.due>now()-interval '12 hours'
 on conflict(event_key,audience) do nothing;
 -- Abandoned claims retry with the original idempotency key. Stop after four attempts.
 update public.dj_email_jobs set status='failed',last_error='Tentativi esauriti',claim_token=null,lease_until=null
 where status='sending' and lease_until<=now() and attempts>=4;
 update public.dj_email_jobs set status='queued',claim_token=null,lease_until=null where status='sending' and lease_until<=now() and attempts<4;
 -- Do not send stale reminders or active confirmations when reservation was cancelled.
 update public.dj_email_jobs j set status='skipped',last_error='Prenotazione annullata, cambiata o evento concluso'
 where j.status='queued' and j.booking_id is not null and j.kind in ('confirmation','modified','payment','resend','reminder7','reminder48','reminder24')
 and not exists(select 1 from public.dj_bookings b where b.id=j.booking_id and b.status='confirmed' and b.payment_state in ('due','paid')
 and (j.audience<>'customer' or b.email=j.payload->>'email')
 and (j.kind not in ('reminder7','reminder48','reminder24') or
 (b.event_state<>'completed' and b.event_date::text=j.payload->>'event_date' and b.start_time::text=j.payload->>'start_time' and ((b.event_date+b.start_time) at time zone 'Europe/Rome')>now())));
 update public.dj_email_jobs j set status='skipped',last_error='Contatto modificato'
 where j.status='queued' and j.audience='customer' and j.kind='cancelled' and j.booking_id is not null
 and exists(select 1 from public.dj_bookings b where b.id=j.booking_id and b.email is distinct from j.payload->>'email');
 -- Keep payload/recipient immutable for idempotent retries.

 with picked as (
   select j.id from public.dj_email_jobs j where j.status='queued' and j.available_at<=now() and j.attempts<4
   order by j.available_at,j.created_at,j.id limit 8 for update skip locked
 ), claimed as (
   update public.dj_email_jobs j set status='sending',attempts=j.attempts+1,lease_until=now()+interval '4 minutes',claim_token=gen_random_uuid()
   from picked p where j.id=p.id returning j.*
 ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
 return result;
end $$;
revoke all on function public.dj_email_claim(text) from public,anon,authenticated;
grant execute on function public.dj_email_claim(text) to service_role;

create function public.dj_email_resend(p_id uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare b public.dj_bookings; j uuid;
begin
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.status<>'confirmed' or b.payment_state not in ('due','paid') then raise exception 'NOT_CONFIRMED'; end if;
 if exists(select 1 from public.dj_email_jobs where booking_id=p_id and kind='resend' and created_at>now()-interval '1 minute') then raise exception 'WAIT_1_MINUTE'; end if;
 insert into public.dj_email_jobs(booking_id,event_key,kind,audience,payload) values
 (b.id,b.id::text||':resend:'||gen_random_uuid()::text,'resend','customer',public.dj_email_snapshot(b)) returning id into j;
 return j;
end $$;
revoke all on function public.dj_email_resend(uuid) from public,anon,authenticated;
grant execute on function public.dj_email_resend(uuid) to service_role;
