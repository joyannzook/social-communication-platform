-- =====================================================================
-- Website Communication Platform — Supabase schema
-- Reconcile with existing sm_communication_routes during integration.
-- This migration is additive and does not modify existing tables.
-- =====================================================================

-- Extensions
create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id);

-- ---------------------------------------------------------------------
-- Communication routes (interim website-side registry)
-- If sm_communication_routes already exists, this migration should be
-- adapted to reuse it. This table mirrors the fields the website needs
-- and exposes an idempotent RPC for the frontend.
-- ---------------------------------------------------------------------
create table if not exists public.sm_website_routes (
  id uuid primary key default gen_random_uuid(),
  route_id text not null unique,                    -- the canonical route_id used across SM flows
  channel text not null default 'website',
  requester_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid,
  reply_destination_ref text,
  route_status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.sm_website_routes enable row level security;

create policy "routes_select_own" on public.sm_website_routes
  for select using (auth.uid() = requester_id);

-- Idempotent: one route per user (channel='website'). Return the route_id.
create or replace function public.sm_website_get_or_create_route(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_route text;
begin
  if p_user_id is null then raise exception 'user_id_required'; end if;

  select route_id into v_route
    from public.sm_website_routes
   where requester_id = p_user_id and channel = 'website' and route_status = 'active'
   order by created_at asc
   limit 1;

  if v_route is not null then return v_route; end if;

  v_route := 'website:' || gen_random_uuid()::text;

  insert into public.sm_website_routes(route_id, channel, requester_id)
       values (v_route, 'website', p_user_id);

  return v_route;
end;
$$;

revoke all on function public.sm_website_get_or_create_route(uuid) from public;
grant execute on function public.sm_website_get_or_create_route(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Conversations
-- ---------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  route_id text references public.sm_website_routes(route_id) on update cascade on delete set null,
  status text not null default 'received',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists conversations_requester_idx
  on public.conversations(requester_id, updated_at desc);

alter table public.conversations enable row level security;

create policy "conversations_select_own" on public.conversations
  for select using (auth.uid() = requester_id);
create policy "conversations_insert_own" on public.conversations
  for insert with check (auth.uid() = requester_id);
create policy "conversations_update_own" on public.conversations
  for update using (auth.uid() = requester_id);
create policy "conversations_delete_own" on public.conversations
  for delete using (auth.uid() = requester_id);

-- ---------------------------------------------------------------------
-- Messages
-- ---------------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid,
  route_id text,
  sender_type text not null check (sender_type in ('user','assistant','system')),
  message_text text not null,
  message_format text not null default 'text',
  client_message_id text,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending','submitted','delivered','failed')),
  created_at timestamptz not null default now()
);

create unique index if not exists messages_client_idempotency_idx
  on public.messages(conversation_id, client_message_id)
  where client_message_id is not null;

create index if not exists messages_conversation_idx
  on public.messages(conversation_id, created_at asc);

alter table public.messages enable row level security;

create policy "messages_select_own" on public.messages
  for select using (auth.uid() = requester_id);
create policy "messages_insert_own" on public.messages
  for insert with check (auth.uid() = requester_id);

-- ---------------------------------------------------------------------
-- Website requests — authoritative idempotency + lifecycle record
-- ---------------------------------------------------------------------
create table if not exists public.website_requests (
  request_id uuid primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  route_id text,
  client_message_id text,
  status text not null default 'received',
  origin_channel text not null default 'website',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists website_requests_conv_idx
  on public.website_requests(conversation_id, created_at desc);

alter table public.website_requests enable row level security;

create policy "wreq_select_own" on public.website_requests
  for select using (auth.uid() = requester_id);

-- ---------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  request_id uuid,
  type text not null,     -- 'completed' | 'clarification' | 'error' | 'status'
  title text not null,
  body text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.notifications enable row level security;

create policy "notifications_select_own" on public.notifications
  for select using (auth.uid() = requester_id);
create policy "notifications_update_own" on public.notifications
  for update using (auth.uid() = requester_id);

-- ---------------------------------------------------------------------
-- Auto-update updated_at
-- ---------------------------------------------------------------------
create or replace function public.tg_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists conversations_touch on public.conversations;
create trigger conversations_touch
  before update on public.conversations
  for each row execute function public.tg_touch_updated_at();

drop trigger if exists messages_insert_touch on public.messages;
-- (messages are append-only; no updated_at needed)

-- ---------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.conversations;
alter publication supabase_realtime add table public.notifications;

-- ---------------------------------------------------------------------
-- Bootstrap profile on new auth user
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)), new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
