-- Private moderation queue; no new client-side privileges on sensitive data.
create table public.loop_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.loop_admins enable row level security;
revoke all on public.loop_admins from public, anon, authenticated;
grant select on public.loop_admins to service_role;
insert into public.loop_admins(user_id)
select id from auth.users where lower(email) = 'vivekraushan03@gmail.com' and email_confirmed_at is not null;

alter table public.videos add column moderation_state text not null default 'visible'
  check (moderation_state in ('visible','held','removed')),
  add column moderation_was_ready boolean not null default false;
alter table public.stories add column moderation_state text not null default 'visible'
  check (moderation_state in ('visible','held','removed'));

create table public.moderation_cases (
  id uuid primary key default gen_random_uuid(),
  target_kind text not null check (target_kind in ('video','story')),
  target_id uuid not null,
  creator_id uuid,
  category text not null check (category in ('nonconsensual','minor_safety','copyright','reupload','spam','technical','harassment','unsafe','sexual_content','other')),
  details jsonb not null check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 12000),
  reporter_hash text,
  created_at timestamptz not null default now(),
  due_at timestamptz not null,
  status text not null default 'open' check (status in ('open','resolved')),
  resolution text,
  resolved_at timestamptz,
  resolved_by uuid
);
create index moderation_cases_due on public.moderation_cases(status,due_at);
create index moderation_cases_target on public.moderation_cases(target_kind,target_id);
create index moderation_cases_rate on public.moderation_cases(reporter_hash,created_at);
create table public.moderation_audit (
  id bigint generated always as identity primary key,
  actor_id uuid,
  target_kind text not null,
  target_id uuid not null,
  case_id uuid,
  action text not null,
  reason text not null,
  created_at timestamptz not null default now()
);
create table public.moderation_notices (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references auth.users(id) on delete cascade,
  target_kind text not null,
  target_id uuid not null,
  category text not null,
  message text not null,
  created_at timestamptz not null default now()
);
alter table public.moderation_cases enable row level security;
alter table public.moderation_audit enable row level security;
alter table public.moderation_notices enable row level security;
revoke all on public.moderation_cases, public.moderation_audit, public.moderation_notices from public, anon, authenticated;
grant select, insert, update on public.moderation_cases, public.moderation_audit, public.moderation_notices to service_role;
grant usage, select on sequence public.moderation_audit_id_seq to service_role;

-- Continue processing in-flight uploads, but never publish held/removed content.
create function loop_internal.enforce_video_moderation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.moderation_state <> 'visible' and new.status = 'ready' then
    new.moderation_was_ready := true;
    new.status := 'review';
  end if;
  return new;
end $$;
revoke all on function loop_internal.enforce_video_moderation() from public, anon, authenticated;
create trigger enforce_video_moderation before update on public.videos
for each row execute function loop_internal.enforce_video_moderation();

-- Existing story feed and media visibility both respect moderation.
alter policy "Active stories are public" on public.stories using (expires_at > now() and moderation_state = 'visible');
create or replace function public.get_public_stories()
returns table(id uuid, creator_id uuid, media_type text, created_at timestamptz, expires_at timestamptz, username text, display_name text, avatar_url text, viewer_viewed boolean)
language sql stable security definer set search_path = '' as $$
  select s.id,s.creator_id,s.media_type,s.created_at,s.expires_at,p.username,p.display_name,p.avatar_url,
    exists(select 1 from public.story_views sv where sv.story_id=s.id and sv.viewer_id=auth.uid())
  from public.stories s join public.profiles p on p.id=s.creator_id
  where s.expires_at > now() and s.moderation_state='visible'
  order by s.created_at desc limit 100
$$;

create function public.submit_moderation_case(p_kind text,p_target uuid,p_category text,p_details jsonb,p_hash text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_creator uuid; v_id uuid; v_due timestamptz; v_urgent boolean;
begin
  if p_kind not in ('video','story') or p_category not in ('nonconsensual','minor_safety','copyright','reupload','spam','technical','harassment','unsafe','sexual_content','other')
    or p_hash is null or length(p_hash)<>64 then raise exception 'invalid report'; end if;
  perform pg_advisory_xact_lock(hashtextextended('moderation-rate:' || p_hash,0));
  if (select count(*) from public.moderation_cases where reporter_hash=p_hash and created_at>now()-interval '1 hour') >= 8 then
    return jsonb_build_object('error','rate_limited');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('moderation-target:' || p_kind || ':' || p_target::text,0));
  if p_kind='video' then select creator_id into v_creator from public.videos where id=p_target for update;
  else select creator_id into v_creator from public.stories where id=p_target for update; end if;
  if v_creator is null then return jsonb_build_object('error','not_found'); end if;
  v_urgent := p_category in ('nonconsensual','minor_safety');
  v_due := now() + case when v_urgent then interval '2 hours' when p_category='copyright' then interval '36 hours' when p_category='reupload' then interval '72 hours' else interval '7 days' end;
  -- Duplicate submissions from the same source return the same open case.
  select id,due_at into v_id,v_due from public.moderation_cases
    where target_kind=p_kind and target_id=p_target and category=p_category and reporter_hash=p_hash and status='open'
    and created_at>now()-interval '1 hour' limit 1;
  if v_id is not null then return jsonb_build_object('id',v_id,'dueAt',v_due); end if;
  v_due := now() + case when v_urgent then interval '2 hours' when p_category='copyright' then interval '36 hours' when p_category='reupload' then interval '72 hours' else interval '7 days' end;
  insert into public.moderation_cases(target_kind,target_id,creator_id,category,details,reporter_hash,due_at)
    values(p_kind,p_target,v_creator,p_category,p_details,p_hash,v_due) returning id into v_id;
  if v_urgent then
    if p_kind='video' then update public.videos set moderation_state='held' where id=p_target and moderation_state='visible';
    else update public.stories set moderation_state='held' where id=p_target and moderation_state='visible'; end if;
    insert into public.moderation_audit(target_kind,target_id,case_id,action,reason) values(p_kind,p_target,v_id,'automatic_hold',p_category);
  end if;
  if p_category in ('copyright','reupload') then
    insert into public.moderation_notices(creator_id,target_kind,target_id,category,message)
    values(v_creator,p_kind,p_target,p_category,'A rights-related report was submitted about your post. Please keep your ownership records available for review.');
  end if;
  return jsonb_build_object('id',v_id,'dueAt',v_due);
end $$;
revoke all on function public.submit_moderation_case(text,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.submit_moderation_case(text,uuid,text,jsonb,text) to service_role;

create function public.moderate_post(p_admin uuid,p_kind text,p_target uuid,p_action text,p_reason text,p_case uuid default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_found boolean;
begin
  if not exists(select 1 from public.loop_admins where user_id=p_admin) then raise exception 'forbidden'; end if;
  if p_kind not in ('video','story') or p_action not in ('hold','remove','restore','resolve') or length(trim(p_reason)) not between 3 and 1000 then raise exception 'invalid action'; end if;
  perform pg_advisory_xact_lock(hashtextextended('moderation-target:' || p_kind || ':' || p_target::text,0));
  if p_case is not null and not exists(select 1 from public.moderation_cases where id=p_case and target_kind=p_kind and target_id=p_target) then
    return jsonb_build_object('error','not_found');
  end if;
  if p_action='resolve' then
    if p_case is null then raise exception 'case required'; end if;
  else
    if p_kind='video' then select true into v_found from public.videos where id=p_target for update;
    else select true into v_found from public.stories where id=p_target for update; end if;
    if v_found is not true then return jsonb_build_object('error','not_found'); end if;
    if p_action='restore' and exists(select 1 from public.moderation_cases where target_kind=p_kind and target_id=p_target and status='open' and category in ('nonconsensual','minor_safety') and id is distinct from p_case) then
      return jsonb_build_object('error','urgent_open');
    end if;
    if p_kind='video' then
      update public.videos set moderation_state=case p_action when 'hold' then 'held' when 'remove' then 'removed' else 'visible' end,
        status=case when p_action='restore' and moderation_was_ready and status='review' and hls_key is not null then 'ready' else status end,
        moderation_was_ready=case when p_action='restore' then false else moderation_was_ready end
      where id=p_target;
    else
      update public.stories set moderation_state=case p_action when 'hold' then 'held' when 'remove' then 'removed' else 'visible' end where id=p_target;
    end if;
  end if;
  if p_case is not null and p_action in ('resolve','remove','restore') then
    update public.moderation_cases set status='resolved',resolution=p_reason,resolved_at=now(),resolved_by=p_admin where id=p_case and status='open';
  end if;
  insert into public.moderation_audit(actor_id,target_kind,target_id,case_id,action,reason) values(p_admin,p_kind,p_target,p_case,p_action,p_reason);
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.moderate_post(uuid,text,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.moderate_post(uuid,text,uuid,text,text,uuid) to service_role;

-- Import legacy reports once; retain original data and IDs. New reports must use
-- the rate-limited Worker, not direct anonymous/authenticated table inserts.
insert into public.moderation_cases(id,target_kind,target_id,creator_id,category,details,created_at,due_at)
select r.id,'video',r.video_id,v.creator_id,r.category,jsonb_build_object('description',r.details,'legacy',true),r.created_at,
  r.created_at + case when r.category in ('nonconsensual','minor_safety') then interval '2 hours' when r.category='copyright' then interval '36 hours' else interval '7 days' end
from public.video_reports r join public.videos v on v.id=r.video_id;
update public.videos v set moderation_state='held' where moderation_state='visible' and exists
(select 1 from public.moderation_cases c where c.target_kind='video' and c.target_id=v.id and c.category in ('nonconsensual','minor_safety'));
revoke insert on public.video_reports from anon,authenticated;

-- The DB-side check closes the race between an uploader deleting and an
-- accepted report. Case records are independent of uploader account deletion.
create function loop_internal.preserve_reported_post() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.moderation_cases
    where target_kind=tg_argv[0] and target_id=old.id and status='open') then
    raise exception 'post has an open moderation case';
  end if;
  return old;
end $$;
revoke all on function loop_internal.preserve_reported_post() from public,anon,authenticated;
create trigger preserve_reported_video before delete on public.videos
for each row execute function loop_internal.preserve_reported_post('video');
create trigger preserve_reported_story before delete on public.stories
for each row execute function loop_internal.preserve_reported_post('story');
