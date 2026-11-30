-- Private configuration for the website inbound dispatcher.
-- The only row stores the Activepieces synchronous webhook URL; no browser role can read it.
begin;

create table public.sm_website_integration_config (
  config_key text primary key check (config_key = 'primary'),
  inbound_webhook_url text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sm_website_integration_config enable row level security;
revoke all on public.sm_website_integration_config from public, anon, authenticated;
grant select, insert, update, delete on public.sm_website_integration_config to service_role;

commit;
