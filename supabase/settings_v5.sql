-- Remove the travel surcharge for all future bookings; preserve historical amounts and date blocks.
update public.dj_settings
set travel_enabled=false, travel_cents=0, revision=revision+1, updated_at=now()
where singleton=true and (travel_enabled or travel_cents<>0);
alter table public.dj_settings alter column travel_enabled set default false;
alter table public.dj_settings alter column travel_cents set default 0;
alter table public.dj_settings add constraint dj_settings_no_travel_surcharge check (not travel_enabled and travel_cents=0);
