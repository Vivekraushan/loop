-- Author permissions remain unchanged. Allow a creator to moderate their own videos.
drop policy if exists "Video owners remove comments on their videos" on public.comments;
create policy "Video owners remove comments on their videos" on public.comments for delete to authenticated
using (exists (select 1 from public.videos as v where v.id = comments.video_id and v.creator_id = (select auth.uid())));
