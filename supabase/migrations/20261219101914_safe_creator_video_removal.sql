-- Atomic removal reservation and durable, service-only storage cleanup.
create table if not exists public.video_removal_cleanup (
  video_id uuid primary key,
  creator_id uuid not null,
  multipart_upload_id text,
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  first_pass_at timestamptz,
  completed_at timestamptz
);
alter table public.video_removal_cleanup enable row level security;
revoke all on public.video_removal_cleanup from public, anon, authenticated;
grant select, update on public.video_removal_cleanup to service_role;
create index if not exists video_removal_cleanup_due_idx on public.video_removal_cleanup (next_attempt_at) where completed_at is null;

create or replace function public.reserve_video_removal(p_video_id uuid,p_creator_id uuid,p_upload_id uuid default null)
returns text
language plpgsql security definer set search_path=''
as $$
declare
  v public.videos%rowtype;
  u public.video_uploads%rowtype;
  j public.video_processing_jobs%rowtype;
  expected_source text;
begin
  if p_video_id is null or p_creator_id is null then return 'not_found'; end if;
  if exists(select 1 from public.video_removal_cleanup where video_id=p_video_id and creator_id=p_creator_id) then return 'accepted'; end if;
  if not exists(select 1 from public.videos where id=p_video_id and creator_id=p_creator_id) then return 'not_found'; end if;
  -- The completion path locks upload, job, video in this order.
  select * into u from public.video_uploads where video_id=p_video_id for update;
  select * into j from public.video_processing_jobs where video_id=p_video_id for update;
  select * into v from public.videos where id=p_video_id and creator_id=p_creator_id for update;
  if not found then
    if exists(select 1 from public.video_removal_cleanup where video_id=p_video_id and creator_id=p_creator_id) then return 'accepted'; end if;
    return 'not_found';
  end if;
  if p_upload_id is not null and (u.id is distinct from p_upload_id or u.status not in ('uploading','uploaded','failed','cancelled')) then return 'active'; end if;
  if j.status='processing' or (u.status='processing' and j.id is null) or j.error_code='delivery_exhausted' then return 'active'; end if;
  -- Purchase preparation locks the video; restrictive foreign keys also
  -- prevent deleting a video with a concurrently inserted purchase/entitlement.
  if exists(select 1 from public.video_purchase_orders where video_id=v.id)
    or exists(select 1 from public.guest_video_purchase_orders where video_id=v.id)
    or exists(select 1 from public.video_purchases where video_id=v.id)
    or exists(select 1 from public.guest_video_purchases where video_id=v.id)
    or exists(select 1 from public.video_entitlements where video_id=v.id)
    or exists(select 1 from public.guest_video_entitlements where video_id=v.id)
    or exists(select 1 from public.video_reports where video_id=v.id)
    then return 'protected'; end if;
  expected_source := 'uploads/' || p_creator_id::text || '/' || p_video_id::text || '/source';
  if (v.source_key is not null and v.source_key<>expected_source)
    or (u.id is not null and (u.user_id<>p_creator_id or u.source_key<>expected_source))
    then return 'manual_review'; end if;
  begin
    insert into public.video_removal_cleanup(video_id,creator_id,multipart_upload_id)
    values(v.id,v.creator_id,case when u.status='uploading' then u.multipart_upload_id else null end);
    delete from public.videos where id=v.id and creator_id=p_creator_id;
  exception when foreign_key_violation then
    return 'protected'; -- Subtransaction rolls back the cleanup reservation too.
  end;
  return 'accepted';
end;
$$;
revoke all on function public.reserve_video_removal(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_video_removal(uuid,uuid,uuid) to service_role;
