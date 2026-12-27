alter table public.dj_bookings add column if not exists discount_cents integer not null default 0 check (discount_cents between 0 and total_cents);
alter table public.dj_bookings add column if not exists paid_cents integer generated always as (case when payment_state='paid' then total_cents-discount_cents else null end) stored;
create or replace function public.dj_stripe_event_v8(p_event text,p_type text,p_id uuid,p_session text,p_subtotal integer,p_total integer,p_discount integer,p_currency text,p_live boolean,p_status text,p_payment_status text)
returns void language plpgsql security invoker set search_path=public as $$
declare b public.dj_bookings; settled boolean; kind text;
begin
 select * into b from public.dj_bookings where id=p_id for update;
 if not found or b.payment<>'stripe' or b.stripe_mode is distinct from 'live' or p_live is distinct from true or p_currency is distinct from 'eur' or b.stripe_session_id is distinct from p_session or p_subtotal is distinct from b.total_cents or p_total is null or p_discount is null or p_total<0 or p_discount<0 or p_total<>p_subtotal-p_discount then raise exception 'STRIPE_MISMATCH'; end if;
 if b.status='confirmed' then return; end if;
 settled := p_status='complete' and ((p_payment_status='paid' and p_total>0) or (p_payment_status in ('no_payment_required','paid') and p_total=0 and p_discount=p_subtotal and p_subtotal>0));
 kind := case when settled then 'checkout.session.completed' when p_status='expired' and p_payment_status='unpaid' then 'checkout.session.expired' when p_status='complete' and p_payment_status='unpaid' and p_type='checkout.session.async_payment_failed' then p_type when p_status='complete' and p_payment_status='unpaid' then 'checkout.session.completed' else null end;
 if kind is null then raise exception 'STRIPE_MISMATCH'; end if;
 perform public.dj_stripe_event(p_event,kind,p_id,p_session,p_subtotal,p_currency,p_live,settled);
 if settled then update public.dj_bookings set discount_cents=p_discount where id=p_id and status='confirmed' and payment_state='paid'; end if;
end; $$;
revoke all on function public.dj_stripe_event_v8(text,text,uuid,text,integer,integer,integer,text,boolean,text,text) from public,anon,authenticated;
grant execute on function public.dj_stripe_event_v8(text,text,uuid,text,integer,integer,integer,text,boolean,text,text) to service_role;