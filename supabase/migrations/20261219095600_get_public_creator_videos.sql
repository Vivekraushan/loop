CREATE OR REPLACE FUNCTION public.get_public_creator_videos(p_creator_id uuid, p_limit integer DEFAULT 24, p_before_created_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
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
    and v.creator_id = p_creator_id
    and (
      p_before_created_at is null
      or (v.created_at, v.id) < (p_before_created_at, p_before_id)
    )
  order by v.created_at desc, v.id desc
  limit greatest(1, least(coalesce(p_limit, 24), 50));
$function$
;
revoke all on function public.get_public_creator_videos(uuid,integer,timestamptz,uuid) from public;
grant execute on function public.get_public_creator_videos(uuid,integer,timestamptz,uuid) to anon,authenticated;
