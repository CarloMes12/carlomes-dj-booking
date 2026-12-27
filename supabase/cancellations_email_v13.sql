-- V13: keep settled transactions independent of the reservation; route operator notices only to the client.
CREATE OR REPLACE FUNCTION public.dj_admin_action(p_action text, p_day date DEFAULT NULL::date, p_reason text DEFAULT ''::text, p_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare b public.dj_bookings;
begin
 if p_action='block' then
 if p_day < (now() at time zone 'Europe/Rome')::date then raise exception 'INVALID_DATE'; end if;
 insert into public.dj_days(day,kind,reason) values(p_day,'manual',coalesce(p_reason,''));
 elsif p_action='unblock' then
 delete from public.dj_days where day=p_day and kind='manual';
 elsif p_action in ('paid','cancel') then
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.status<>'confirmed' or b.payment_state not in ('due','paid') then raise exception 'INVALID_STATE'; end if;
 if p_action='paid' then
 if b.payment<>'cash' or b.payment_state<>'due' then raise exception 'INVALID_STATE'; end if;
 update public.dj_bookings set payment_state='paid',paid_at=now() where id=p_id;
 else
 -- Cancel the event without changing settled amounts or issuing refunds.
 update public.dj_bookings set status='cancelled',payment_state=case when b.payment_state='paid' then 'paid' else 'failed' end where id=p_id;
 delete from public.dj_days where booking_id=p_id; end if;
 else raise exception 'INVALID_ACTION'; end if;
end; $function$;

CREATE OR REPLACE FUNCTION public.dj_email_on_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare prev_confirmed boolean:=false; prev_paid boolean:=false; base text:=new.id::text;
begin
 if tg_op='UPDATE' then
   prev_confirmed:=old.status='confirmed' and old.payment_state in ('due','paid');
   prev_paid:=old.payment_state='paid' and old.status='confirmed';
 end if;
 if new.status='confirmed' and new.payment_state in ('due','paid') then
   if not prev_confirmed then
     perform public.dj_email_enqueue(new,'confirmation',base||':confirm',case when new.source='manual' then array['customer'] else array['customer','admin'] end);
   elsif tg_op='UPDATE' and
    (new.event_date,new.start_time,new.end_time,new.first_name,new.last_name,new.email,new.phone,new.event_type,new.guests,new.venue,new.address,new.songs,new.notes,new.package_id,new.total_cents)
     is distinct from
    (old.event_date,old.start_time,old.end_time,old.first_name,old.last_name,old.email,old.phone,old.event_type,old.guests,old.venue,old.address,old.songs,old.notes,old.package_id,old.total_cents) then
     perform public.dj_email_enqueue(new,'modified',base||':modify:'||gen_random_uuid()::text,array['customer']);
   end if;
   if new.payment_state='paid' and not prev_paid then
     perform public.dj_email_enqueue(new,'payment',base||':paid',case when new.payment='cash' then array['customer'] else array['customer','admin'] end);
   end if;
 elsif prev_confirmed and new.status='cancelled' then
   perform public.dj_email_enqueue(new,'cancelled',base||':cancel:'||gen_random_uuid()::text,array['customer']);
 end if;
 return new;
exception when others then
 -- Booking transactions and Stripe reconciliation must never depend on email.
 raise warning 'DJ mail enqueue failed (SQLSTATE %)',SQLSTATE;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.dj_stripe_event(p_event text, p_type text, p_id uuid, p_session text, p_total integer, p_currency text, p_live boolean, p_paid boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare b public.dj_bookings;
begin
 insert into public.dj_stripe_events(event_id) values(p_event) on conflict do nothing;
 if not found then return; end if;
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.payment<>'stripe' or b.total_cents<>p_total or p_currency<>'eur'
 or (b.stripe_mode='live')<>p_live or (b.stripe_session_id is not null and b.stripe_session_id<>p_session)
 then raise exception 'STRIPE_MISMATCH'; end if;
 update public.dj_bookings set stripe_session_id=p_session where id=b.id;
 if b.status='confirmed' or (b.status='cancelled' and b.payment_state='paid') then return; end if; -- Never reopen or downgrade a settled event.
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
end; $function$;

CREATE OR REPLACE FUNCTION public.dj_stripe_event_v8(p_event text, p_type text, p_id uuid, p_session text, p_subtotal integer, p_total integer, p_discount integer, p_currency text, p_live boolean, p_status text, p_payment_status text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare b public.dj_bookings; settled boolean; kind text;
begin
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.payment<>'stripe' or b.stripe_mode is distinct from 'live' or p_live is distinct from true or p_currency is distinct from 'eur' or b.stripe_session_id is distinct from p_session or p_subtotal is distinct from b.total_cents or p_total is null or p_discount is null or p_total<0 or p_discount<0 or p_total<>p_subtotal-p_discount then raise exception 'STRIPE_MISMATCH'; end if;
 if b.status='confirmed' or (b.status='cancelled' and b.payment_state='paid') then return; end if;
 settled := p_status='complete' and ((p_payment_status='paid' and p_total>0) or (p_payment_status in ('no_payment_required','paid') and p_total=0 and p_discount=p_subtotal and p_subtotal>0));
 kind := case when settled then 'checkout.session.completed' when p_status='expired' and p_payment_status='unpaid' then 'checkout.session.expired' when p_status='complete' and p_payment_status='unpaid' and p_type='checkout.session.async_payment_failed' then p_type when p_status='complete' and p_payment_status='unpaid' then 'checkout.session.completed' else null end;
 if kind is null then raise exception 'STRIPE_MISMATCH'; end if;
 -- Apply the verified discount before the confirmed transition so the email snapshot is accurate.
 if settled then update public.dj_bookings set discount_cents=p_discount where id=p_id and status in ('awaiting_payment','processing'); end if;
 perform public.dj_stripe_event(p_event,kind,p_id,p_session,p_subtotal,p_currency,p_live,settled);
end; $function$;

-- Preserve previous access restrictions (only server-side service role).
revoke all on function public.dj_admin_action(text,date,text,uuid),public.dj_email_on_booking(),public.dj_stripe_event(text,text,uuid,text,integer,text,boolean,boolean),public.dj_stripe_event_v8(text,text,uuid,text,integer,integer,integer,text,boolean,text,text) from public,anon,authenticated;
grant execute on function public.dj_admin_action(text,date,text,uuid),public.dj_email_on_booking(),public.dj_stripe_event(text,text,uuid,text,integer,text,boolean,boolean),public.dj_stripe_event_v8(text,text,uuid,text,integer,integer,integer,text,boolean,text,text) to service_role;
-- Do not send queued admin copies of already performed manual operations.
update public.dj_email_jobs j set status='skipped',last_error='Notifica amministratore non necessaria'
where j.audience='admin' and j.status='queued' and (
 j.kind in ('modified','cancelled') or
 (j.kind='payment' and j.payload->>'payment'='cash') or
 (j.kind='confirmation' and exists(select 1 from public.dj_bookings b where b.id=j.booking_id and b.source='manual'))
);

