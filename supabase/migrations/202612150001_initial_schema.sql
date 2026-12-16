create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (char_length(username) between 3 and 32),
  display_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now()
);

create table public.videos (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  format text not null check (format in ('short', 'long')),
  duration_seconds integer not null,
  status text not null default 'processing' check (status in ('processing', 'ready', 'failed')),
  source_key text unique,
  hls_key text unique,
  poster_key text,
  created_at timestamptz not null default now(),
  check (
    (format = 'short' and duration_seconds between 30 and 120)
    or (format = 'long' and duration_seconds between 121 and 1800)
  )
);

create table public.video_likes (
  video_id uuid not null references public.videos (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create table public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followed_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);

create table public.saved_videos (
  user_id uuid not null references public.profiles (id) on delete cascade,
  video_id uuid not null references public.videos (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

create table public.stories (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  media_key text not null,
  media_type text not null check (media_type in ('image', 'video')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at > created_at and expires_at <= created_at + interval '24 hours')
);

create index videos_ready_feed_idx on public.videos (created_at desc) where status = 'ready';
create index comments_video_created_idx on public.comments (video_id, created_at desc);
create index follows_followed_idx on public.follows (followed_id, follower_id);
create index stories_expires_at_idx on public.stories (expires_at desc);

alter table public.profiles enable row level security;
alter table public.videos enable row level security;
alter table public.video_likes enable row level security;
alter table public.comments enable row level security;
alter table public.follows enable row level security;
alter table public.saved_videos enable row level security;
alter table public.stories enable row level security;

revoke all on public.profiles, public.videos, public.video_likes, public.comments,
  public.follows, public.saved_videos, public.stories from anon, authenticated;

grant select (id, username, display_name, avatar_url, created_at) on public.profiles to anon, authenticated;
grant update (username, display_name, avatar_url) on public.profiles to authenticated;

grant select (id, creator_id, title, description, format, duration_seconds, hls_key, poster_key, created_at)
  on public.videos to anon, authenticated;

grant select, insert, delete on public.video_likes to authenticated;
grant select on public.comments to anon, authenticated;
grant insert, delete on public.comments to authenticated;
grant select, insert, delete on public.follows to authenticated;
grant select, insert, delete on public.saved_videos to authenticated;
grant select on public.stories to anon, authenticated;
grant delete on public.stories to authenticated;

create policy "Profiles are public"
  on public.profiles for select
  using (true);

create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "Ready videos and owners can read videos"
  on public.videos for select
  using (status = 'ready' or creator_id = (select auth.uid()));

create policy "Users read their own likes"
  on public.video_likes for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users like videos as themselves"
  on public.video_likes for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.videos
      where videos.id = video_id and videos.status = 'ready'
    )
  );

create policy "Users remove their own likes"
  on public.video_likes for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "Comments on ready videos are public"
  on public.comments for select
  using (
    exists (
      select 1 from public.videos
      where videos.id = video_id and videos.status = 'ready'
    )
  );

create policy "Signed-in users comment as themselves"
  on public.comments for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.videos
      where videos.id = video_id and videos.status = 'ready'
    )
  );

create policy "Authors remove their own comments"
  on public.comments for delete to authenticated
  using (author_id = (select auth.uid()));

create policy "Users read their own follows"
  on public.follows for select to authenticated
  using (follower_id = (select auth.uid()));

create policy "Users follow as themselves"
  on public.follows for insert to authenticated
  with check (follower_id = (select auth.uid()));

create policy "Users unfollow as themselves"
  on public.follows for delete to authenticated
  using (follower_id = (select auth.uid()));

create policy "Users read their own saved videos"
  on public.saved_videos for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Users save ready videos"
  on public.saved_videos for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.videos
      where videos.id = video_id and videos.status = 'ready'
    )
  );

create policy "Users unsave their own videos"
  on public.saved_videos for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "Active stories are public"
  on public.stories for select
  using (expires_at > now());

create policy "Users delete their own stories"
  on public.stories for delete to authenticated
  using (creator_id = (select auth.uid()));

create function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    'user_' || substr(replace(new.id::text, '-', ''), 1, 12),
    coalesce(nullif(left(new.raw_user_meta_data ->> 'display_name', 80), ''), 'New creator')
  );
  return new;
end;
$$;

revoke all on function public.create_profile_for_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();
