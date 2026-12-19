-- Record self-declarations, not age/identity/consent verification.
alter table public.videos add column if not exists content_declaration_version text;
alter table public.videos add column if not exists content_declared_at timestamptz;
alter table public.stories add column if not exists content_declaration_version text;
alter table public.stories add column if not exists content_declared_at timestamptz;

create or replace function public.create_video_upload_declared(
  p_video_id uuid, p_upload_id uuid, p_creator_id uuid, p_title text,
  p_description text, p_format text, p_duration_seconds integer,
  p_visibility text, p_price_minor integer, p_preview_seconds integer,
  p_category text, p_source_key text, p_multipart_upload_id text,
  p_total_bytes bigint, p_content_type text, p_declaration_version text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare result uuid;
begin
  if p_declaration_version is distinct from 'v1' then
    raise exception 'content declaration required' using errcode = '22023';
  end if;
  result := public.create_video_upload(p_video_id,p_upload_id,p_creator_id,p_title,
    p_description,p_format,p_duration_seconds,p_visibility,p_price_minor,p_preview_seconds,
    p_category,p_source_key,p_multipart_upload_id,p_total_bytes,p_content_type);
  update public.videos set content_declaration_version=p_declaration_version,content_declared_at=now()
    where id=p_video_id and creator_id=p_creator_id;
  if not found then raise exception 'missing video'; end if;
  return result;
end;
$$;
revoke all on function public.create_video_upload_declared(uuid,uuid,uuid,text,text,text,integer,text,integer,integer,text,text,text,bigint,text,text) from public,anon,authenticated;
grant execute on function public.create_video_upload_declared(uuid,uuid,uuid,text,text,text,integer,text,integer,integer,text,text,text,bigint,text,text) to service_role;

-- Only the server is allowed to record attestations.
revoke insert(content_declaration_version,content_declared_at), update(content_declaration_version,content_declared_at) on public.videos from public,anon,authenticated;
revoke insert(content_declaration_version,content_declared_at), update(content_declaration_version,content_declared_at) on public.stories from public,anon,authenticated;

-- Specific urgent safety report categories supplement the existing reporting flow.
alter table public.video_reports drop constraint if exists video_reports_category_check;
alter table public.video_reports add constraint video_reports_category_check
  check (category in ('spam','harassment','copyright','unsafe','other','nonconsensual','minor_safety','sexual_content'));

-- A service-only reversible moderation hold. Existing public feed and media
-- authorization require status='ready', so held videos are not served.
alter table public.videos drop constraint if exists videos_status_check;
alter table public.videos add constraint videos_status_check
  check (status in ('processing','ready','failed','review'));
create or replace function public.set_video_review_hold(p_video_id uuid,p_hold boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_hold is null then raise exception 'hold decision required'; end if;
  if p_hold then
    update public.videos set status='review' where id=p_video_id and status='ready';
  else
    update public.videos set status='ready' where id=p_video_id and status='review';
  end if;
  return found;
end;
$$;
revoke all on function public.set_video_review_hold(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_video_review_hold(uuid,boolean) to service_role;

-- Reconcile the previously deployed age self-declaration with staging.
alter table public.profiles add column if not exists age_confirmed_at timestamptz;
revoke select(age_confirmed_at), insert(age_confirmed_at), update(age_confirmed_at) on public.profiles from public,anon,authenticated;
create or replace function public.confirm_adult() returns void
language sql security definer set search_path='' as $$
  update public.profiles set age_confirmed_at=coalesce(age_confirmed_at,now()) where id=auth.uid();
$$;
revoke all on function public.confirm_adult() from public,anon;
grant execute on function public.confirm_adult() to authenticated;

-- Read-only, owner-scoped creator library. No storage identifiers or payment data.
create index if not exists videos_creator_created_idx on public.videos (creator_id, created_at desc, id desc);
create or replace function public.get_my_videos(
  p_limit integer default 24, p_before_created_at timestamptz default null, p_before_id uuid default null
)
returns table (id uuid, title text, created_at timestamptz, duration_seconds integer, visibility text, stage text)
language sql stable security definer set search_path = ''
as $$
  select v.id, v.title, v.created_at, v.duration_seconds, v.visibility,
    case
      when v.status = 'review' then 'review'
      when v.status = 'ready' then 'ready'
      when v.status = 'failed' or u.status = 'failed' or j.status = 'failed' then 'failed'
      when u.status = 'uploading' then 'uploading'
      when j.status = 'queued' then 'queued'
      when j.status = 'processing' then 'processing'
      else 'preparing'
    end
  from public.videos v
  left join public.video_uploads u on u.video_id = v.id and u.user_id = v.creator_id
  left join public.video_processing_jobs j on j.upload_id = u.id and j.video_id = v.id
  where auth.uid() is not null and v.creator_id = auth.uid()
    and ((p_before_created_at is null and p_before_id is null)
      or (p_before_created_at is not null and p_before_id is not null
        and (v.created_at, v.id) < (p_before_created_at, p_before_id)))
  order by v.created_at desc, v.id desc
  limit greatest(1, least(coalesce(p_limit, 24), 50));
$$;
revoke all on function public.get_my_videos(integer,timestamptz,uuid) from public, anon;
grant execute on function public.get_my_videos(integer,timestamptz,uuid) to authenticated;


-- Held material must be retained for moderation/support, not creator-deleted.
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
  if v.status='review' then return 'protected'; end if;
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

