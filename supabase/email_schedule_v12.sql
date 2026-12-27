-- Schedule only after the dj-email Edge Function and secrets are deployed.
select cron.schedule('dj-email-v12','* * * * *',$job$
select net.http_post(url:='https://cnpvpkzjpdwpfdppbjqf.supabase.co/functions/v1/dj-email',
 headers:=jsonb_build_object('Content-Type','application/json','x-dj-worker',(select decrypted_secret from vault.decrypted_secrets where name='dj_email_worker_v12')),
 body:='{}'::jsonb,timeout_milliseconds:=110000) as request_id;
$job$);
