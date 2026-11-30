-- Stage A website communication layer.
-- Additive integration with the existing SM request, route, event and outbound infrastructure.
-- This migration is a repository artifact only; it has not been applied to a database.

begin;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  status text not null default 'received',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_requester_updated_idx
  on public.conversations(requester_id, updated_at desc);

create table public.website_requests (
  request_id uuid primary key references public.sm_requests(request_id) on delete restrict,
  external_request_id text not null unique,
  client_request_id text not null,
  conversation_id uuid not null references public.conversations(id) on delete restrict,
  requester_id uuid not null references auth.users(id) on delete cascade,
  route_id uuid not null references public.sm_communication_routes(route_id) on delete restrict,
  status text not null default 'received',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_requests_requester_client_uq unique (requester_id, client_request_id)
);
create index website_requests_conversation_created_idx
  on public.website_requests(conversation_id, created_at desc);
create index website_requests_route_idx on public.website_requests(route_id);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete restrict,
  requester_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid references public.sm_requests(request_id) on delete restrict,
  route_id uuid references public.sm_communication_routes(route_id) on delete restrict,
  sender_type text not null check (sender_type in ('user','assistant','system')),
  message_text text not null,
  message_format text not null default 'text',
  client_request_id text,
  outbound_id uuid references public.sm_outbound_queue(outbound_id) on delete restrict,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending','submitted','delivered','failed')),
  created_at timestamptz not null default now(),
  constraint messages_client_request_uq unique (requester_id, client_request_id),
  constraint messages_outbound_uq unique (outbound_id)
);
create index messages_conversation_created_idx
  on public.messages(conversation_id, created_at asc, id asc);
create index messages_request_idx on public.messages(request_id);
create index messages_route_idx on public.messages(route_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete restrict,
  request_id uuid references public.sm_requests(request_id) on delete restrict,
  idempotency_key text,
  type text not null,
  title text not null,
  body text,
  read boolean not null default false,
  created_at timestamptz not null default now(),
  constraint notifications_owner_idempotency_uq unique (requester_id, idempotency_key)
);
create index notifications_owner_created_idx
  on public.notifications(requester_id, created_at desc);

-- Durable inbound handoff only; public.sm_outbound_queue remains the sole outbound queue.
create table public.sm_website_inbound_handoff (
  handoff_id uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.sm_requests(request_id) on delete restrict,
  route_id uuid not null references public.sm_communication_routes(route_id) on delete restrict,
  conversation_id uuid not null references public.conversations(id) on delete restrict,
  message_id uuid not null unique references public.messages(id) on delete restrict,
  external_request_id text not null unique,
  client_request_id text not null,
  handoff_payload jsonb not null check (jsonb_typeof(handoff_payload) = 'object'),
  delivery_status text not null default 'queued'
    check (delivery_status in ('queued','claimed','accepted','dead_letter')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 8 check (max_attempts between 1 and 20),
  available_at timestamptz not null default now(),
  claimed_by text,
  claim_expires_at timestamptz,
  last_error jsonb,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint website_handoff_claim_state_ck check (
    (delivery_status = 'claimed' and claimed_by is not null and claim_expires_at is not null)
    or (delivery_status <> 'claimed' and claimed_by is null and claim_expires_at is null)
  )
);
create index website_handoff_ready_idx
  on public.sm_website_inbound_handoff(available_at, created_at)
  where delivery_status = 'queued';
create index website_handoff_expired_claim_idx
  on public.sm_website_inbound_handoff(claim_expires_at)
  where delivery_status = 'claimed';

-- Fail safely if the existing route data violates the approved website invariant.
do $$
begin
  if exists (
    select 1 from public.sm_communication_routes
    where origin_channel = 'website' and request_id is null
  ) then
    raise exception 'website routes without request_id exist; reconcile before migration';
  end if;
  if exists (
    select request_id from public.sm_communication_routes
    where origin_channel = 'website'
    group by request_id having count(*) > 1
  ) then
    raise exception 'duplicate website routes per request exist; reconcile before migration';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.sm_communication_routes'::regclass
      and conname = 'sm_website_route_requires_request_ck'
  ) then
    alter table public.sm_communication_routes
      add constraint sm_website_route_requires_request_ck
      check (origin_channel <> 'website' or request_id is not null) not valid;
  end if;
end;
$$;
alter table public.sm_communication_routes
  validate constraint sm_website_route_requires_request_ck;
create unique index sm_website_one_route_per_request_uq
  on public.sm_communication_routes(request_id)
  where origin_channel = 'website';

-- Website-only updated_at trigger; no shared trigger/function is replaced.
create or replace function public.sm_website_touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;
revoke all on function public.sm_website_touch_updated_at() from public, anon, authenticated;
grant execute on function public.sm_website_touch_updated_at() to authenticated, service_role;
create trigger website_conversations_touch before update on public.conversations
  for each row execute function public.sm_website_touch_updated_at();
create trigger website_requests_touch before update on public.website_requests
  for each row execute function public.sm_website_touch_updated_at();
create trigger website_handoff_touch before update on public.sm_website_inbound_handoff
  for each row execute function public.sm_website_touch_updated_at();

-- RLS: browser reads own records; it cannot write messages, routes, requests or handoffs.
alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.website_requests enable row level security;
alter table public.messages enable row level security;
alter table public.notifications enable row level security;
alter table public.sm_website_inbound_handoff enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles
  for update to authenticated using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy conversations_select_own on public.conversations
  for select to authenticated using ((select auth.uid()) = requester_id);
create policy conversations_insert_own on public.conversations
  for insert to authenticated with check ((select auth.uid()) = requester_id);
create policy conversations_update_own on public.conversations
  for update to authenticated using ((select auth.uid()) = requester_id)
  with check ((select auth.uid()) = requester_id);

create policy website_requests_select_own on public.website_requests
  for select to authenticated using ((select auth.uid()) = requester_id);
create policy messages_select_own on public.messages
  for select to authenticated using ((select auth.uid()) = requester_id);
create policy notifications_select_own on public.notifications
  for select to authenticated using ((select auth.uid()) = requester_id);
create policy notifications_update_own on public.notifications
  for update to authenticated using ((select auth.uid()) = requester_id)
  with check ((select auth.uid()) = requester_id);

revoke all on public.profiles, public.conversations, public.website_requests,
  public.messages, public.notifications, public.sm_website_inbound_handoff
  from anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, insert on public.conversations to authenticated;
grant update (title) on public.conversations to authenticated;
grant select on public.website_requests, public.messages, public.notifications to authenticated;
grant update (read) on public.notifications to authenticated;
grant all on public.profiles, public.conversations, public.website_requests,
  public.messages, public.notifications, public.sm_website_inbound_handoff to service_role;

-- One atomic intake transaction: message + shared request + canonical route + durable handoff.
create or replace function public.sm_website_accept_message(
  p_requester_id uuid,
  p_conversation_id uuid,
  p_client_request_id text,
  p_message_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client_request_id text;
  v_provider_message_id text;
  v_external_request_id text;
  v_request_id uuid;
  v_route_id uuid;
  v_reply_destination_ref text;
  v_message_id uuid;
  v_handoff_id uuid;
  v_handoff_status text;
  v_delivery_status text;
  v_existing_text text;
  v_existing_conversation_id uuid;
  v_conversation public.conversations%rowtype;
  v_route public.sm_communication_routes%rowtype;
  v_payload jsonb;
begin
  if p_requester_id is null or p_conversation_id is null then
    raise exception 'invalid_identity';
  end if;
  if coalesce(pg_catalog.btrim(p_client_request_id), '') = '' then
    raise exception 'client_request_id_required';
  end if;
  if coalesce(pg_catalog.btrim(p_message_text), '') = '' then
    raise exception 'empty_message';
  end if;
  if pg_catalog.length(p_message_text) > 8000 then
    raise exception 'message_too_long';
  end if;

  v_client_request_id := (p_client_request_id::uuid)::text;
  v_provider_message_id := 'web:' || p_requester_id::text || ':' || v_client_request_id;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_requester_id::text || ':' || v_client_request_id, 0)
  );

  select * into v_conversation
  from public.conversations
  where id = p_conversation_id and requester_id = p_requester_id
  for update;
  if not found then
    if exists (select 1 from public.conversations where id = p_conversation_id) then
      raise exception 'conversation_forbidden';
    end if;
    raise exception 'conversation_not_found';
  end if;

  -- Same client key + same body returns the original request/route/message/handoff.
  select wr.request_id, wr.external_request_id, wr.route_id, wr.conversation_id,
         m.id, m.message_text, h.handoff_id, h.delivery_status, m.delivery_status
    into v_request_id, v_external_request_id, v_route_id, v_existing_conversation_id,
         v_message_id, v_existing_text, v_handoff_id, v_handoff_status, v_delivery_status
  from public.website_requests wr
  join public.messages m on m.request_id = wr.request_id
  join public.sm_website_inbound_handoff h on h.request_id = wr.request_id
  where wr.requester_id = p_requester_id
    and wr.client_request_id = v_client_request_id
  for update of wr, m, h;
  if found then
    if v_existing_conversation_id is distinct from p_conversation_id
      or v_existing_text <> p_message_text then
      raise exception 'idempotency_conflict';
    end if;
    return pg_catalog.jsonb_build_object(
      'message_id', v_message_id, 'request_id', v_request_id,
      'external_request_id', v_external_request_id, 'route_id', v_route_id,
      'handoff_id', v_handoff_id, 'handoff_status', v_handoff_status,
      'delivery_status', v_delivery_status, 'duplicate', true
    );
  end if;

  -- Reuse the shared request creator and its existing (requester, client ID) idempotency key.
  v_request_id := public.sm_create_request(pg_catalog.jsonb_build_object(
    'client_request_id', v_client_request_id,
    'requester_id', p_requester_id::text,
    'origin_channel', 'website',
    'origin_conversation_id', p_conversation_id::text,
    'origin_provider_message_id', v_provider_message_id,
    'request_payload', pg_catalog.jsonb_build_object(
      'message', pg_catalog.jsonb_build_object('text', p_message_text, 'format', 'text')
    ),
    'metadata', pg_catalog.jsonb_build_object('created_by', 'website-inbound')
  ));

  if not exists (
    select 1 from public.sm_requests
    where request_id = v_request_id
      and requester_id = p_requester_id::text
      and origin_channel = 'website'
      and origin_conversation_id = p_conversation_id::text
  ) then
    raise exception 'client_request_id_conflicts_with_existing_request';
  end if;

  select external_request_id into v_external_request_id
  from public.sm_requests where request_id = v_request_id for update;
  if v_external_request_id is null then
    v_external_request_id := 'webreq:' || pg_catalog.gen_random_uuid()::text;
    update public.sm_requests set external_request_id = v_external_request_id
      where request_id = v_request_id and external_request_id is null;
    select external_request_id into v_external_request_id
      from public.sm_requests where request_id = v_request_id;
  end if;

  -- Stable provider_message_id makes shared route registration idempotent.
  select * into v_route
  from public.sm_communication_routes
  where origin_channel = 'website' and provider_message_id = v_provider_message_id
  for update;
  if found then
    if v_route.request_id is distinct from v_request_id
      or v_route.requester_id is distinct from p_requester_id::text
      or v_route.conversation_id is distinct from p_conversation_id::text
      or v_route.route_status <> 'active' then
      raise exception 'existing_route_relationship_conflict';
    end if;
    v_route_id := v_route.route_id;
    v_reply_destination_ref := v_route.reply_destination_ref;
  else
    v_reply_destination_ref := 'website:v1:' ||
      pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text;
    v_route_id := public.sm_register_route(pg_catalog.jsonb_build_object(
      'request_id', v_request_id,
      'origin_channel', 'website',
      'requester_id', p_requester_id::text,
      'conversation_id', p_conversation_id::text,
      'provider_message_id', v_provider_message_id,
      'inbound_flow_id', 'SM-00C',
      'outbound_flow_id', 'SM-00C-OUT',
      'reply_destination_ref', v_reply_destination_ref,
      'metadata', pg_catalog.jsonb_build_object('destination_type', 'website_conversation')
    ));
  end if;

  insert into public.website_requests(
    request_id, external_request_id, client_request_id,
    conversation_id, requester_id, route_id, status
  ) values (
    v_request_id, v_external_request_id, v_client_request_id,
    p_conversation_id, p_requester_id, v_route_id, 'received'
  );

  insert into public.messages(
    conversation_id, requester_id, request_id, route_id, sender_type,
    message_text, message_format, client_request_id, delivery_status
  ) values (
    p_conversation_id, p_requester_id, v_request_id, v_route_id, 'user',
    p_message_text, 'text', v_client_request_id, 'pending'
  ) returning id into v_message_id;

  v_payload := pg_catalog.jsonb_build_object(
    'schema_version', '1.1.0',
    'event_type', 'USER_MESSAGE',
    'request_id', v_external_request_id,
    'external_request_id', v_external_request_id,
    'internal_request_id', v_request_id,
    'client_request_id', v_client_request_id,
    'origin', pg_catalog.jsonb_build_object(
      'channel', 'website', 'receiver_flow', 'SM-00C',
      'requester_id', p_requester_id::text,
      'conversation_id', p_conversation_id::text,
      'provider_message_id', v_provider_message_id,
      'route_id', v_route_id
    ),
    'message', pg_catalog.jsonb_build_object('text', p_message_text, 'format', 'text'),
    'message_id', v_message_id,
    'received_at', pg_catalog.to_char(pg_catalog.now() at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  insert into public.sm_website_inbound_handoff(
    request_id, route_id, conversation_id, message_id,
    external_request_id, client_request_id, handoff_payload
  ) values (
    v_request_id, v_route_id, p_conversation_id, v_message_id,
    v_external_request_id, v_client_request_id, v_payload
  ) returning handoff_id into v_handoff_id;

  update public.conversations
    set title = case when title = 'New conversation'
      then pg_catalog.left(pg_catalog.btrim(p_message_text), 60) else title end,
      status = 'received'
  where id = p_conversation_id;

  return pg_catalog.jsonb_build_object(
    'message_id', v_message_id, 'request_id', v_request_id,
    'external_request_id', v_external_request_id, 'route_id', v_route_id,
    'handoff_id', v_handoff_id, 'handoff_status', 'queued',
    'delivery_status', 'pending', 'duplicate', false
  );
end;
$$;

create or replace function public.sm_website_claim_inbound_handoff(
  p_worker text, p_limit integer default 10, p_lease_seconds integer default 90
)
returns setof public.sm_website_inbound_handoff
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_worker, '') = '' then raise exception 'worker_required'; end if;
  if p_limit < 1 or p_limit > 100 then raise exception 'invalid_limit'; end if;
  if p_lease_seconds < 15 or p_lease_seconds > 900 then raise exception 'invalid_lease'; end if;

  update public.sm_website_inbound_handoff
    set delivery_status = case when attempt_count >= max_attempts then 'dead_letter' else 'queued' end,
        claimed_by = null,
        claim_expires_at = null,
        available_at = case when attempt_count >= max_attempts then available_at else pg_catalog.now() end,
        last_error = case when attempt_count >= max_attempts
          then coalesce(last_error, '{}'::jsonb) || '{"code":"lease_expired_max_attempts"}'::jsonb
          else last_error end
  where delivery_status = 'claimed' and claim_expires_at <= pg_catalog.now();

  update public.messages m set delivery_status = 'failed'
  from public.sm_website_inbound_handoff h
  where h.message_id = m.id and h.delivery_status = 'dead_letter'
    and m.delivery_status = 'pending';

  return query
  with picked as (
    select handoff_id from public.sm_website_inbound_handoff
    where delivery_status = 'queued' and available_at <= pg_catalog.now()
      and attempt_count < max_attempts
    order by available_at, created_at
    for update skip locked
    limit p_limit
  )
  update public.sm_website_inbound_handoff h
    set delivery_status = 'claimed', claimed_by = p_worker,
        claim_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds),
        attempt_count = attempt_count + 1
  from picked where h.handoff_id = picked.handoff_id
  returning h.*;
end;
$$;

create or replace function public.sm_website_finish_inbound_handoff(
  p_handoff_id uuid, p_worker text, p_accepted boolean, p_error jsonb default null
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_handoff public.sm_website_inbound_handoff%rowtype;
  v_next_status text;
begin
  select * into v_handoff from public.sm_website_inbound_handoff
  where handoff_id = p_handoff_id for update;
  if not found or v_handoff.delivery_status <> 'claimed'
    or v_handoff.claimed_by <> p_worker then
    raise exception 'handoff_claim_mismatch';
  end if;

  if p_accepted then
    update public.sm_website_inbound_handoff
      set delivery_status = 'accepted', accepted_at = pg_catalog.now(),
          claimed_by = null, claim_expires_at = null, last_error = null
    where handoff_id = p_handoff_id;
    update public.messages set delivery_status = 'submitted'
      where id = v_handoff.message_id;
  else
    v_next_status := case when v_handoff.attempt_count >= v_handoff.max_attempts
      then 'dead_letter' else 'queued' end;
    update public.sm_website_inbound_handoff
      set delivery_status = v_next_status,
          available_at = case when v_next_status = 'queued'
            then pg_catalog.now() + pg_catalog.make_interval(
              secs => least(3600, (pg_catalog.power(2, least(attempt_count, 8))::integer) * 10)
            ) else available_at end,
          claimed_by = null, claim_expires_at = null,
          last_error = coalesce(p_error, '{"code":"gateway_rejected"}'::jsonb)
    where handoff_id = p_handoff_id;
    if v_next_status = 'dead_letter' then
      update public.messages set delivery_status = 'failed' where id = v_handoff.message_id;
    end if;
  end if;
  return true;
end;
$$;

revoke all on function public.sm_website_accept_message(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.sm_website_claim_inbound_handoff(text, integer, integer)
  from public, anon, authenticated;
revoke all on function public.sm_website_finish_inbound_handoff(uuid, text, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.sm_website_accept_message(uuid, uuid, text, text) to service_role;
grant execute on function public.sm_website_claim_inbound_handoff(text, integer, integer) to service_role;
grant execute on function public.sm_website_finish_inbound_handoff(uuid, text, boolean, jsonb) to service_role;

-- Add publication members only if the publication exists and the table is not already included.
do $$
declare v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['messages','conversations','notifications'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute pg_catalog.format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;

commit;
