-- Private post-event feedback. Scheduling stays disabled until site and worker are deployed.
alter table public.dj_email_config add column reviews_enabled_at timestamptz;
alter table public.dj_email_jobs drop constraint dj_email_jobs_kind_check;
alter table public.dj_email_jobs add constraint dj_email_jobs_kind_check check (kind in ('confirmation','payment','modified','cancelled','reminder7','reminder48','reminder24','resend','test','review'));
create table public.dj_booking_reviews (
 booking_id uuid primary key references public.dj_bookings(id) on delete cascade,
 token uuid not null unique default gen_random_uuid(),
 recipient_version uuid not null,
 due_at timestamptz not null,
 requested_at timestamptz not null default now(),
 reliability smallint check(reliability between 1 and 5),
 punctuality smallint check(punctuality between 1 and 5),
 entertainment smallint check(entertainment between 1 and 5),
 music smallint check(music between 1 and 5),
 audio smallint check(audio between 1 and 5),
 comment text not null default '' check(char_length(comment)<=1000),
 submitted_at timestamptz,
 constraint review_complete check ((submitted_at is null and reliability is null and punctuality is null and entertainment is null and music is null and audio is null and comment='') or (submitted_at is not null and reliability is not null and punctuality is not null and entertainment is not null and music is not null and audio is not null))
);
alter table public.dj_booking_reviews enable row level security;
revoke all on public.dj_booking_reviews from public,anon,authenticated;
grant select,insert,update on public.dj_booking_reviews to service_role;
create index dj_reviews_submitted_idx on public.dj_booking_reviews(submitted_at desc) where submitted_at is not null;

-- Local morning after the party's start date, never earlier than six hours after its actual end.
create function public.dj_review_due(d date, st time, en time) returns timestamptz language sql stable set search_path='' as $$
 select greatest(((d+1)+time '10:00') at time zone 'Europe/Rome', (((d+case when en<st then 1 else 0 end)+en) at time zone 'Europe/Rome')+interval '6 hours');
$$;
create function public.dj_review_schedule() returns void language sql set search_path='' as $$
 with eligible as (
  select b.id,b.portal_token,public.dj_review_due(b.event_date,b.start_time,b.end_time) as due_at
  from public.dj_bookings b cross join public.dj_email_config c
  where c.reviews_enabled_at is not null and b.status='confirmed' and b.payment_state in ('due','paid')
   and public.dj_review_due(b.event_date,b.start_time,b.end_time)>=greatest(c.reviews_enabled_at,b.created_at)
   and public.dj_review_due(b.event_date,b.start_time,b.end_time)<=now()
   and public.dj_review_due(b.event_date,b.start_time,b.end_time)>now()-interval '2 days'
 ), invitations as (
  insert into public.dj_booking_reviews(booking_id,recipient_version,due_at)
  select id,portal_token,due_at from eligible
  on conflict(booking_id) do update set token=gen_random_uuid(),recipient_version=excluded.recipient_version,due_at=excluded.due_at,requested_at=now()
  where dj_booking_reviews.submitted_at is null and (dj_booking_reviews.recipient_version,dj_booking_reviews.due_at) is distinct from (excluded.recipient_version,excluded.due_at)
  returning booking_id,token
 )
 insert into public.dj_email_jobs(booking_id,event_key,kind,audience,payload)
 select b.id,b.id::text||':review:'||i.token::text,'review','customer',public.dj_email_snapshot(b)||jsonb_build_object('review_token',i.token)
 from invitations i join public.dj_bookings b on b.id=i.booking_id
 on conflict(event_key,audience) do nothing;
$$;
-- Return only the minimal fields, never the booking portal token or another person's data.
create function public.dj_review_read(p_token uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('first_name',b.first_name,'event_date',b.event_date,'submitted',r.submitted_at is not null)
 from public.dj_booking_reviews r join public.dj_bookings b on b.id=r.booking_id
 where r.token=p_token and r.recipient_version=b.portal_token and b.status='confirmed' and b.payment_state in ('due','paid')
 and r.due_at=public.dj_review_due(b.event_date,b.start_time,b.end_time) and r.due_at<=now();
$$;
create function public.dj_review_submit(p_token uuid,p_reliability integer,p_punctuality integer,p_entertainment integer,p_music integer,p_audio integer,p_comment text) returns jsonb language plpgsql set search_path='' as $$
 declare r public.dj_booking_reviews; b public.dj_bookings;
 begin
  if p_reliability is null or p_punctuality is null or p_entertainment is null or p_music is null or p_audio is null or p_reliability not between 1 and 5 or p_punctuality not between 1 and 5 or p_entertainment not between 1 and 5 or p_music not between 1 and 5 or p_audio not between 1 and 5 or p_comment is null or char_length(p_comment)>1000 then return jsonb_build_object('invalid',true); end if;
  select * into r from public.dj_booking_reviews where token=p_token;
  if not found then return null; end if;
  select * into b from public.dj_bookings where id=r.booking_id for update;
  if not found then return null; end if;
  select * into r from public.dj_booking_reviews where booking_id=b.id and token=p_token for update;
  if not found or r.recipient_version is distinct from b.portal_token or b.status<>'confirmed' or b.payment_state not in ('due','paid') or r.due_at<>public.dj_review_due(b.event_date,b.start_time,b.end_time) or r.due_at>now() then return null; end if;
  if r.submitted_at is not null then return jsonb_build_object('ok',true,'already',true); end if;
  update public.dj_booking_reviews set reliability=p_reliability,punctuality=p_punctuality,entertainment=p_entertainment,music=p_music,audio=p_audio,comment=trim(p_comment),submitted_at=now() where booking_id=b.id;
  return jsonb_build_object('ok',true,'already',false);
 end;
$$;
-- Recheck eligible invitation immediately before sending, including cancellation, contact changes and rescheduling.
create function public.dj_review_mail_valid(p_id uuid,p_token uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.dj_booking_reviews r join public.dj_bookings b on b.id=r.booking_id
 where b.id=p_id and r.token=p_token and r.submitted_at is null and b.status='confirmed' and b.payment_state in ('due','paid') and r.recipient_version=b.portal_token and r.due_at=public.dj_review_due(b.event_date,b.start_time,b.end_time) and r.due_at<=now());
$$;
create function public.dj_review_admin(p_offset integer default 0) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
 'count',(select count(*) from public.dj_booking_reviews where submitted_at is not null),
 'requested',(select count(distinct booking_id) from public.dj_email_jobs where kind='review' and status='sent'),
 'averages',(select jsonb_build_object('reliability',round(avg(reliability),2),'punctuality',round(avg(punctuality),2),'entertainment',round(avg(entertainment),2),'music',round(avg(music),2),'audio',round(avg(audio),2),'overall',round(avg((reliability+punctuality+entertainment+music+audio)/5.0),2)) from public.dj_booking_reviews where submitted_at is not null),
 'rows',(select coalesce(jsonb_agg(to_jsonb(q) order by q.submitted_at desc,q.booking_id),'[]'::jsonb) from (select r.booking_id,r.reliability,r.punctuality,r.entertainment,r.music,r.audio,r.comment,r.submitted_at,b.first_name,b.last_name,b.event_date,b.event_type,b.package_id,b.code from public.dj_booking_reviews r join public.dj_bookings b on b.id=r.booking_id where r.submitted_at is not null order by r.submitted_at desc,r.booking_id limit 50 offset greatest(0,coalesce(p_offset,0))) q));
$$;
revoke all on function public.dj_review_due(date,time,time), public.dj_review_schedule(), public.dj_review_read(uuid), public.dj_review_submit(uuid,integer,integer,integer,integer,integer,text), public.dj_review_mail_valid(uuid,uuid),public.dj_review_admin(integer) from public,anon,authenticated;
grant execute on function public.dj_review_due(date,time,time), public.dj_review_schedule(), public.dj_review_read(uuid), public.dj_review_submit(uuid,integer,integer,integer,integer,integer,text), public.dj_review_mail_valid(uuid,uuid),public.dj_review_admin(integer) to service_role;
