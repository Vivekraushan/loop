-- Reviewed against production on 2026-12-19. Existing upload rows are all below
-- 500 MiB. Validate before replacing the old constraint; do not delete any rows.
-- The migration is additive/reconcilable on both original and already-relaxed DBs.
begin;

do $$
begin
  if exists (select 1 from public.video_uploads where total_bytes > 524288000) then
    raise exception 'Existing upload exceeds proposed limit; stop for review';
  end if;
end $$;
do $$
begin
  -- Supports a staging database where this exact constraint was already applied.
  if not exists (
    select 1 from pg_constraint where conrelid='public.video_uploads'::regclass
      and conname='video_uploads_max_500_mib'
  ) then
    alter table public.video_uploads
      add constraint video_uploads_max_500_mib check (total_bytes between 1 and 524288000);
  end if;
end $$;
alter table public.video_uploads drop constraint if exists video_uploads_total_bytes_check;

-- Original repository calls its combined duration rule videos_check.
-- Live production already has videos_duration_limits. Only drop the old rule
-- when it has the expected duration/format definition; never touch other checks.
do $$
declare
  old_definition text;
begin
  select pg_get_constraintdef(oid) into old_definition
  from pg_constraint where conrelid='public.videos'::regclass and conname='videos_check';
  if old_definition is not null then
    if position('duration_seconds' in old_definition)=0 or position('format' in old_definition)=0
       or position('30' in old_definition)=0 or position('121' in old_definition)=0 then
      raise exception 'Unexpected videos_check definition; stop for review';
    end if;
    alter table public.videos drop constraint videos_check;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.videos'::regclass and conname='videos_duration_limits') then
    alter table public.videos add constraint videos_duration_limits check (
      (format='short' and duration_seconds between 1 and 120)
      or (format='long' and duration_seconds between 1 and 1800)
    );
  end if;
end $$;

-- Atomic publication / failure recording. Use existing service-role privileges,
-- not SECURITY DEFINER. No public/creator role receives direct access.
create or replace function public.finalize_video_processing_job(
  p_job_id uuid, p_video_id uuid, p_upload_id uuid, p_attempt integer, p_status text,
  p_hls_key text, p_poster_key text, p_preview_key text,
  p_duration_seconds integer, p_preview_seconds integer, p_error_code text
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  j public.video_processing_jobs%rowtype;
  u public.video_uploads%rowtype;
  v public.videos%rowtype;
  prefix text;
begin
  if p_status not in ('ready','failed') or p_status is null or p_attempt is null or p_attempt < 0 then
    raise exception 'Invalid completion';
  end if;
  -- complete_video_upload already locks the upload before its job.
  select * into u from public.video_uploads where id=p_upload_id for update;
  if not found or u.video_id <> p_video_id then return 'stale'; end if;
  select * into j from public.video_processing_jobs where id=p_job_id and video_id=p_video_id and upload_id=p_upload_id for update;
  if not found or j.attempts <> p_attempt then return 'stale'; end if;
  if j.status='ready' then return 'already_ready'; end if;
  if j.status='failed' and not (j.error_code='delivery_exhausted' and p_status='ready') then return 'already_failed'; end if;
  select * into v from public.videos where id=p_video_id for update;
  if not found or v.creator_id <> u.user_id or v.status='ready' then return 'stale'; end if;
  if p_status='ready' then
    prefix := 'processed/' || v.creator_id::text || '/' || v.id::text;
    if p_hls_key is distinct from (prefix || '/full/master.m3u8')
       or p_poster_key is distinct from (prefix || '/poster.jpg')
       or p_preview_key is distinct from (prefix || '/preview/index.m3u8')
       or p_duration_seconds is null or p_duration_seconds < 1
       or p_duration_seconds > (case when v.format='short' then 120 else 1800 end)
       or p_preview_seconds is null or p_preview_seconds < 1
       or p_preview_seconds <> least(v.preview_seconds,p_duration_seconds) then
      raise exception 'Invalid output';
    end if;
    update public.videos set hls_key=p_hls_key, poster_key=p_poster_key,
      preview_key=p_preview_key, duration_seconds=p_duration_seconds,
      preview_seconds=p_preview_seconds, status='ready' where id=v.id;
    update public.video_uploads set status='ready',updated_at=now() where id=u.id;
    update public.video_processing_jobs set status='ready',completed_at=now(),error_code=null where id=j.id;
    return 'ready';
  end if;
  if p_error_code is null or p_error_code !~ '^[a-z0-9_-]{1,64}$' then raise exception 'Invalid failure code'; end if;
  update public.videos set status='failed' where id=v.id;
  update public.video_uploads set status='failed',updated_at=now() where id=u.id;
  update public.video_processing_jobs set status='failed',completed_at=now(),error_code=p_error_code where id=j.id;
  return 'failed';
end;
$$;
revoke all on function public.finalize_video_processing_job(uuid,uuid,uuid,integer,text,text,text,text,integer,integer,text) from public, anon, authenticated;
grant execute on function public.finalize_video_processing_job(uuid,uuid,uuid,integer,text,text,text,text,integer,integer,text) to service_role;

commit;
