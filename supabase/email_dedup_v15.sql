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
   -- Online payment approval is included in the booking confirmation. Stripe sends its own receipt.
   -- Keep the separate customer notification when cash is marked paid later.
   if new.payment='cash' and new.payment_state='paid' and not prev_paid then
     perform public.dj_email_enqueue(new,'payment',base||':paid',array['customer']);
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

revoke all on function public.dj_email_on_booking() from public,anon,authenticated;
grant execute on function public.dj_email_on_booking() to service_role;
