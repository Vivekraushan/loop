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
