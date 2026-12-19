-- Admin-granted Loop badge + pinned video. This badge is not age/identity verification.
-- Users can NOT write these columns (no UPDATE grant): the tick is granted only by the
-- service role or database administrator, and pinning goes through set_pinned_video() which checks ownership.
alter table public.profiles
  add column if not exists verified_until timestamptz,
  add column if not exists pinned_video_id uuid references public.videos (id) on delete set null;

grant select (verified_until, pinned_video_id) on public.profiles to anon, authenticated;

create or replace function public.set_pinned_video(p_video_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to pin a video.' using errcode = '42501';
  end if;
  if p_video_id is not null and not exists (
    select 1 from public.videos as v
    where v.id = p_video_id and v.creator_id = auth.uid() and v.status = 'ready'
  ) then
    raise exception 'You can only pin one of your own published videos.' using errcode = '42501';
  end if;
  update public.profiles set pinned_video_id = p_video_id where id = auth.uid();
end;
$$;

revoke all on function public.set_pinned_video(uuid) from public, anon;
grant execute on function public.set_pinned_video(uuid) to authenticated;

-- Admin-only grant. No payment webhook is enabled by this migration.
create or replace function public.grant_verified(p_user_id uuid, p_days integer)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_until timestamptz;
begin
  if p_days is null or p_days < 1 or p_days > 3660 then
    raise exception 'p_days must be between 1 and 3660';
  end if;
  update public.profiles
     set verified_until = greatest(coalesce(verified_until, now()), now()) + make_interval(days => p_days)
   where id = p_user_id
   returning verified_until into new_until;
  if new_until is null then
    raise exception 'Profile not found';
  end if;
  return new_until;
end;
$$;

create or replace function public.revoke_verified(p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles set verified_until = null where id = p_user_id;
$$;

revoke all on function public.grant_verified(uuid, integer) from public, anon, authenticated;
revoke all on function public.revoke_verified(uuid) from public, anon, authenticated;
grant execute on function public.grant_verified(uuid, integer) to service_role;
grant execute on function public.revoke_verified(uuid) to service_role;
