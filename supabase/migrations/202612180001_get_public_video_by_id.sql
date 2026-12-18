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
    (select count(*) from public.video_likes as l where l.video_id = v.id),
    (select count(*) from public.comments as c where c.video_id = v.id),
    (select count(*) from public.video_view_events as ve where ve.video_id = v.id),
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
  where v.id = p_video_id
    and v.status = 'ready'
  limit 1;
$function$
;
revoke all on function public.get_public_video_by_id(uuid) from public;
grant execute on function public.get_public_video_by_id(uuid) to anon, authenticated;
