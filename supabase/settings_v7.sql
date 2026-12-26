-- Bulk availability management. Existing bookings and manual blocks remain intact.
create or replace function public.dj_admin_days(p_action text,p_days date[],p_reason text default '')
returns integer
language plpgsql security invoker set search_path=public as $$
declare requested integer; affected integer;
begin
 if p_action is null or p_action not in ('block','unblock') or p_days is null
  or cardinality(p_days)<1 or cardinality(p_days)>730 or length(coalesce(p_reason,''))>150
  or exists(select 1 from unnest(p_days) as d(day) where d.day is null)
 then raise exception 'INVALID_DATE'; end if;
 select count(distinct day) into requested from unnest(p_days) as d(day);
 if p_action='block' then
  if exists(select 1 from unnest(p_days) as d(day) where d.day<(now() at time zone 'Europe/Rome')::date)
   then raise exception 'INVALID_DATE'; end if;
  -- The primary key prevents a manual block from replacing an existing reservation.
  insert into public.dj_days(day,kind,reason)
   select distinct d.day,'manual',coalesce(p_reason,'') from unnest(p_days) as d(day) order by d.day;
  get diagnostics affected=row_count;
 else
  delete from public.dj_days where day=any(p_days) and kind='manual';
  get diagnostics affected=row_count;
 end if;
 if affected<>requested then raise exception 'DATE_UNAVAILABLE'; end if;
 return affected;
exception when unique_violation then
 raise exception 'DATE_UNAVAILABLE' using errcode='P0001';
end; $$;
revoke all on function public.dj_admin_days(text,date[],text) from public,anon,authenticated;
grant execute on function public.dj_admin_days(text,date[],text) to service_role;
-- Show a fixed public message; retain the existing payment, package and availability settings.
update public.dj_settings set booking_notice='Contattami per informazioni su tutti gli eventi.',revision=revision+1,updated_at=now()
where singleton=true and booking_notice is distinct from 'Contattami per informazioni su tutti gli eventi.';
