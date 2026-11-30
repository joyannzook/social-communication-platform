-- Website-only outbound lease recovery and claim wrapper.
-- The shared channel claim function remains unchanged for ntfy and WhatsApp.
begin;

create or replace function public.sm_website_claim_outbound(
  p_worker text,
  p_limit integer default 10,
  p_lease_seconds integer default 90
)
returns setof public.sm_outbound_queue
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(p_worker, '') = '' then raise exception 'worker_required'; end if;
  if p_limit < 1 or p_limit > 100 then raise exception 'invalid_limit'; end if;
  if p_lease_seconds < 15 or p_lease_seconds > 900 then raise exception 'invalid_lease'; end if;

  update public.sm_outbound_queue
    set delivery_status = case when attempt_count >= max_attempts then 'dead_letter' else 'queued' end,
        claimed_by = null,
        claim_expires_at = null,
        available_at = case when attempt_count >= max_attempts then available_at else pg_catalog.now() end,
        last_error = coalesce(last_error, '{}'::jsonb) || '{"code":"website_outbound_lease_expired"}'::jsonb,
        updated_at = pg_catalog.now()
  where channel = 'website'
    and delivery_status in ('claimed','sending')
    and claim_expires_at is not null
    and claim_expires_at <= pg_catalog.now();

  return query
    select * from public.sm_claim_outbound_channel(p_worker, 'website', p_limit, p_lease_seconds);
end;
$$;

revoke all on function public.sm_website_claim_outbound(text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.sm_website_claim_outbound(text, integer, integer)
  to service_role;

commit;
