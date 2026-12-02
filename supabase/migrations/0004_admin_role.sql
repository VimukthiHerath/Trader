-- A platform admin is someone who runs TradeFlow itself (imports the Customs data, sees data-freshness warnings).
-- Company users stay 'agent' or 'owner' and never see those warnings. Grant it by hand, for example:
--   update public.profiles set role = 'admin' where user_id = (select id from auth.users where email = 'you@example.com');
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('agent', 'owner', 'admin'));
