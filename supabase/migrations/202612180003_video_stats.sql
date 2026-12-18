set local lock_timeout='5s';
lock table public.videos,public.video_likes,public.comments,public.video_view_events in share row exclusive mode;
create schema if not exists loop_internal;
revoke all on schema loop_internal from public,anon,authenticated;
create table loop_internal.video_stats(video_id uuid primary key references public.videos(id) on delete cascade,like_count bigint not null default 0 check(like_count>=0),comment_count bigint not null default 0 check(comment_count>=0),view_count bigint not null default 0 check(view_count>=0));
alter table loop_internal.video_stats enable row level security;
revoke all on loop_internal.video_stats from public,anon,authenticated;
insert into loop_internal.video_stats select v.id,coalesce(l.n,0),coalesce(c.n,0),coalesce(e.n,0) from public.videos v left join (select video_id,count(*) n from public.video_likes group by video_id) l on l.video_id=v.id left join (select video_id,count(*) n from public.comments group by video_id) c on c.video_id=v.id left join (select video_id,count(*) n from public.video_view_events group by video_id) e on e.video_id=v.id;
create function loop_internal.init_video_stats() returns trigger language plpgsql security definer set search_path='' as $$ begin insert into loop_internal.video_stats(video_id) values(new.id); return new; end $$;
revoke all on function loop_internal.init_video_stats() from public,anon,authenticated;
create trigger init_video_stats after insert on public.videos for each row execute function loop_internal.init_video_stats();
create function loop_internal.adjust_video_stats() returns trigger language plpgsql security definer set search_path='' as $$
declare col text; old_id uuid; new_id uuid;
begin
col:=case tg_table_name when 'video_likes' then 'like_count' when 'comments' then 'comment_count' when 'video_view_events' then 'view_count' end;
if col is null or tg_table_schema<>'public' then raise exception 'Unexpected engagement table'; end if;
if tg_op<>'INSERT' then old_id:=old.video_id; end if;
if tg_op<>'DELETE' then new_id:=new.video_id; end if;
if old_id is not distinct from new_id then return null; end if;
perform 1 from loop_internal.video_stats where video_id in(old_id,new_id) order by video_id for update;
if old_id is not null then execute format('update loop_internal.video_stats set %I=%I-1 where video_id=$1',col,col) using old_id; end if;
if new_id is not null then execute format('update loop_internal.video_stats set %I=%I+1 where video_id=$1',col,col) using new_id; end if;
return null;
end $$;
revoke all on function loop_internal.adjust_video_stats() from public,anon,authenticated;
create trigger maintain_video_stats after insert or delete or update of video_id on public.video_likes for each row execute function loop_internal.adjust_video_stats();
create trigger maintain_video_stats after insert or delete or update of video_id on public.comments for each row execute function loop_internal.adjust_video_stats();
create trigger maintain_video_stats after insert or delete or update of video_id on public.video_view_events for each row execute function loop_internal.adjust_video_stats();
CREATE OR REPLACE FUNCTION public.get_public_video_by_id(p_video_id uuid)
 RETURNS TABLE(id uuid, creator_id uuid, title text, description text, format text, duration_seconds integer, created_at timestamp with time zone, visibility text, price_minor integer, preview_seconds integer, category text, creator_username text, creator_display_name text, creator_avatar_url text, like_count bigint, comment_count bigint, view_count bigint, viewer_liked boolean, viewer_saved boolean, viewer_purchased boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    v.id,
    v.creator_id,
    v.title,
    v.description,
    v.format,
    v.duration_seconds,
    v.created_at,
    v.visibility,
    v.price_minor,
    v.preview_seconds,
    v.category,
    p.username,
    p.display_name,
    p.avatar_url,
    coalesce(stats.like_count,0),
    coalesce(stats.comment_count,0),
    coalesce(stats.view_count,0),
    exists (
      select 1 from public.video_likes as l
      where l.video_id = v.id and l.user_id = auth.uid()
    ),
    exists (
      select 1 from public.saved_videos as s
      where s.video_id = v.id and s.user_id = auth.uid()
    ),
    exists (
      select 1 from public.video_entitlements as e
      where e.video_id = v.id and e.buyer_id = auth.uid() and e.revoked_at is null
    )
  from public.videos as v
  join public.profiles as p on p.id = v.creator_id
 left join loop_internal.video_stats stats on stats.video_id=v.id
  where v.id = p_video_id
    and v.status = 'ready'
  limit 1;
$function$
;
CREATE OR REPLACE FUNCTION public.get_public_video_feed_filtered(p_search text, p_limit integer DEFAULT 24, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, creator_id uuid, title text, description text, format text, duration_seconds integer, created_at timestamp with time zone, visibility text, price_minor integer, preview_seconds integer, category text, creator_username text, creator_display_name text, creator_avatar_url text, like_count bigint, comment_count bigint, view_count bigint, viewer_liked boolean, viewer_saved boolean, viewer_purchased boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    v.id,
    v.creator_id,
    v.title,
    v.description,
    v.format,
    v.duration_seconds,
    v.created_at,
    v.visibility,
    v.price_minor,
    v.preview_seconds,
    v.category,
    p.username,
    p.display_name,
    p.avatar_url,
    coalesce(stats.like_count,0),
    coalesce(stats.comment_count,0),
    coalesce(stats.view_count,0),
    exists (
      select 1 from public.video_likes as l
      where l.video_id = v.id and l.user_id = auth.uid()
    ),
    exists (
      select 1 from public.saved_videos as s
      where s.video_id = v.id and s.user_id = auth.uid()
    ),
    exists (
      select 1 from public.video_entitlements as e
      where e.video_id = v.id and e.buyer_id = auth.uid() and e.revoked_at is null
    )
  from public.videos as v
  join public.profiles as p on p.id = v.creator_id
 left join loop_internal.video_stats stats on stats.video_id=v.id
  where v.status = 'ready'
    and (
      nullif(trim(p_search), '') is null
      or strpos(lower(v.title), lower(left(trim(p_search), 100))) > 0
      or strpos(lower(v.description), lower(left(trim(p_search), 100))) > 0
      or strpos(lower(v.category), lower(left(trim(p_search), 100))) > 0
      or strpos(lower(p.username), lower(left(trim(p_search), 100))) > 0
      or strpos(lower(p.display_name), lower(left(trim(p_search), 100))) > 0
    )
    and (
      p_before_created_at is null
      or (v.created_at, v.id) < (p_before_created_at, p_before_id)
    )
  order by v.created_at desc, v.id desc
  limit greatest(1, least(coalesce(p_limit, 24), 50));
$function$
;