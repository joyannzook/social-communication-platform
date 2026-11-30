-- Enqueue website-visible lifecycle updates from the shared event ledger.
begin;

create or replace function public.sm_website_enqueue_event_reply(p_event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_external_id text;
  v_request_id uuid;
  v_origin_channel text;
  v_route_id uuid;
  v_recipient_ref text;
  v_route_status text;
  v_event_type text;
  v_status text;
  v_text text;
  v_payload jsonb;
  v_idempotency text;
  v_inserted_id uuid;
  v_payload_data jsonb;
  v_platform text;
  v_selected integer;
  v_archived integer;
  v_buffer integer;
  v_failed integer;
begin
  if jsonb_typeof(p_event) <> 'object' then
    raise exception 'event_must_be_object';
  end if;

  v_external_id := nullif(pg_catalog.btrim(p_event->>'request_id'), '');
  v_event_type := coalesce(p_event->>'event_type', '');
  if v_external_id is null or v_event_type = '' then
    return jsonb_build_object('queued', false, 'reason', 'event_not_addressable');
  end if;

  select r.request_id, r.origin_channel
    into v_request_id, v_origin_channel
  from public.sm_requests r
  where r.external_request_id = v_external_id
  order by r.created_at
  limit 1;

  if v_request_id is null or v_origin_channel <> 'website' then
    return jsonb_build_object('queued', false, 'reason', 'not_a_website_request');
  end if;

  select cr.route_id, cr.reply_destination_ref, cr.route_status
    into v_route_id, v_recipient_ref, v_route_status
  from public.sm_communication_routes cr
  join public.website_requests wr
    on wr.request_id = cr.request_id
   and wr.route_id = cr.route_id
  where cr.request_id = v_request_id
    and cr.origin_channel = 'website'
    and wr.requester_id = cr.requester_id
    and wr.conversation_id = cr.conversation_id
    and cr.route_status in ('active','closed')
  order by cr.created_at desc
  limit 1;

  if v_route_id is null or coalesce(v_recipient_ref, '') = '' then
    raise exception 'website_route_not_found_for_event';
  end if;

  v_payload_data := coalesce(p_event->'payload', '{}'::jsonb);
  v_platform := coalesce(nullif(v_payload_data->>'source_platform',''), 'requested platform');
  v_selected := coalesce(nullif(v_payload_data->>'selected_count','')::integer, 0);
  v_archived := coalesce(nullif(v_payload_data->>'archived_count','')::integer, 0);
  v_buffer := coalesce(nullif(v_payload_data->>'buffer_success_count','')::integer, 0);
  v_failed := coalesce(nullif(v_payload_data->>'failure_count','')::integer, 0);
  v_status := null;
  v_text := null;

  case v_event_type
    when 'request_accepted' then
      v_status := 'processing';
      v_text := 'Your request has been accepted and is now processing. Updates will appear in this conversation.';
    when 'processor_started' then
      v_status := 'processing';
      v_text := 'Processing has started for your ' || v_platform || ' request.';
    when 'buffer_processing_started' then
      v_status := 'processing';
      v_text := 'Your selected videos are being prepared for the destination account.';
    when 'archive_pipeline_started' then
      v_status := 'processing';
      v_text := 'Your processed videos are being saved to your archive.';
    when 'request_reconciled' then
      if p_event->>'status' = 'completed' then
        v_status := 'completed';
        v_text := 'Your request is complete. Selected: ' || v_selected ||
          '; archived: ' || v_archived || '; saved to Buffer: ' || v_buffer ||
          '; failed: ' || v_failed || '.';
      elsif p_event->>'status' = 'partially_completed' then
        v_status := 'partially_completed';
        v_text := 'Your request is partially complete. Selected: ' || v_selected ||
          '; archived: ' || v_archived || '; saved to Buffer: ' || v_buffer ||
          '; failed: ' || v_failed || '.';
      elsif p_event->>'status' = 'failed' then
        v_status := 'failed';
        v_text := 'Your request could not be completed. Failed items: ' || v_failed || '.';
      end if;
    when 'request_failed', 'processor_failed' then
      v_status := 'failed';
      v_text := coalesce(
        nullif(v_payload_data->>'error_message',''),
        nullif(v_payload_data->>'reason',''),
        'Your request could not be completed. Please review the request and try again.'
      );
    else
      return jsonb_build_object('queued', false, 'reason', 'event_type_not_user_visible');
  end case;

  if v_text is null or v_text = '' then
    return jsonb_build_object('queued', false, 'reason', 'event_has_no_user_message');
  end if;

  v_idempotency := 'website-event:' || coalesce(
    nullif(p_event->>'idempotency_key',''),
    v_external_id || ':' || coalesce(p_event->>'source_flow_id','unknown') ||
      ':' || v_event_type || ':' || coalesce(p_event->>'stage','')
  );

  v_payload := jsonb_build_object('text', v_text, 'format', 'text');
  if v_status is not null then
    v_payload := v_payload || jsonb_build_object('status', v_status);
  end if;

  insert into public.sm_outbound_queue(
    request_id, route_id, channel, recipient_ref, message_type,
    message_payload, idempotency_key
  ) values (
    v_request_id, v_route_id, 'website', v_recipient_ref, 'text',
    v_payload, v_idempotency
  )
  on conflict (idempotency_key) do nothing
  returning outbound_id into v_inserted_id;

  return jsonb_build_object(
    'queued', v_inserted_id is not null,
    'duplicate', v_inserted_id is null,
    'outbound_id', v_inserted_id,
    'request_id', v_request_id,
    'route_id', v_route_id,
    'status', v_status
  );
end;
$$;

revoke all on function public.sm_website_enqueue_event_reply(jsonb)
  from public, anon, authenticated;
grant execute on function public.sm_website_enqueue_event_reply(jsonb)
  to service_role;

commit;
