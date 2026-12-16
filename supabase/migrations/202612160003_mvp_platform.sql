alter table public.videos
  add column if not exists visibility text not null default 'public',
  add column if not exists price_minor integer,
  add column if not exists preview_seconds integer not null default 15,
  add column if not exists category text not null default 'General',
  add column if not exists preview_key text;

alter table public.videos
  add constraint videos_visibility_valid
    check (visibility in ('public', 'exclusive')),
  add constraint videos_price_valid
    check (
      (visibility = 'public' and price_minor is null)
      or (visibility = 'exclusive' and price_minor > 0)
    ),
  add constraint videos_preview_valid
    check (preview_seconds between 1 and duration_seconds),
  add constraint videos_category_length
    check (char_length(category) between 1 and 48);

alter table public.comments
  add column if not exists parent_comment_id uuid references public.comments (id) on delete cascade;

alter table public.comments
  add constraint comments_id_video_unique unique (id, video_id),
  add constraint comments_parent_same_video
    foreign key (parent_comment_id, video_id)
    references public.comments (id, video_id) on delete cascade;

create table public.video_uploads (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null unique references public.videos (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  source_key text not null unique,
  multipart_upload_id text not null,
  total_bytes bigint not null check (total_bytes between 1 and 2147483648),
  content_type text not null,
  status text not null default 'uploading'
    check (status in ('uploading', 'uploaded', 'processing', 'ready', 'failed', 'cancelled')),
  expires_at timestamptz not null default now() + interval '24 hours',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index video_uploads_user_created_idx on public.video_uploads (user_id, created_at desc);
create index video_uploads_expiration_idx on public.video_uploads (expires_at) where status = 'uploading';

create table public.video_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos (id) on delete cascade,
  upload_id uuid not null references public.video_uploads (id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'ready', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  error_code text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (upload_id)
);

create index video_processing_jobs_queue_idx on public.video_processing_jobs (created_at)
  where status = 'queued';

create table public.watch_history (
  user_id uuid not null references public.profiles (id) on delete cascade,
  video_id uuid not null references public.videos (id) on delete cascade,
  position_seconds integer not null default 0 check (position_seconds >= 0),
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

create index watch_history_user_updated_idx on public.watch_history (user_id, updated_at desc);

create table public.story_views (
  story_id uuid not null references public.stories (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

create table public.video_view_events (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos (id) on delete cascade,
  viewer_id uuid references public.profiles (id) on delete set null,
  visitor_hash text check (visitor_hash is null or char_length(visitor_hash) = 64),
  view_date date not null default current_date,
  created_at timestamptz not null default now(),
  check (viewer_id is not null or visitor_hash is not null)
);

create index video_view_events_video_created_idx on public.video_view_events (video_id, created_at desc);
create unique index video_view_events_user_daily_idx
  on public.video_view_events (video_id, viewer_id, view_date) where viewer_id is not null;
create unique index video_view_events_visitor_daily_idx
  on public.video_view_events (video_id, visitor_hash, view_date) where visitor_hash is not null;

create table public.video_reports (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  category text not null check (category in ('spam', 'harassment', 'copyright', 'unsafe', 'other')),
  details text not null default '' check (char_length(details) <= 1000),
  created_at timestamptz not null default now(),
  unique (video_id, reporter_id)
);

create table public.platform_settings (
  singleton boolean primary key default true check (singleton),
  commission_basis_points integer not null default 1000
    check (commission_basis_points between 0 and 5000),
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (singleton, commission_basis_points)
values (true, 1000)
on conflict (singleton) do nothing;

create table public.video_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  video_id uuid not null references public.videos (id) on delete restrict,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 128),
  provider_order_id text unique,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'refunded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (buyer_id, idempotency_key)
);

create index video_purchase_orders_buyer_created_idx
  on public.video_purchase_orders (buyer_id, created_at desc);

create unique index video_purchase_orders_one_pending_idx
  on public.video_purchase_orders (buyer_id, video_id) where status = 'pending';

create table public.guest_video_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos (id) on delete restrict,
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  access_token_hash text not null check (access_token_hash ~ '^[0-9a-f]{64}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 128),
  provider_order_id text unique,
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'refunded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (email_hash, idempotency_key)
);

create index guest_video_purchase_orders_email_created_idx
  on public.guest_video_purchase_orders (email_hash, created_at desc);
create unique index guest_video_purchase_orders_one_pending_idx
  on public.guest_video_purchase_orders (email_hash, video_id) where status = 'pending';

create table public.video_purchases (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  creator_id uuid not null references public.profiles (id) on delete restrict,
  video_id uuid not null references public.videos (id) on delete restrict,
  order_id uuid not null unique references public.video_purchase_orders (id) on delete restrict,
  provider_payment_id text not null unique,
  gross_minor integer not null check (gross_minor > 0),
  commission_minor integer not null check (commission_minor >= 0),
  creator_net_minor integer not null check (creator_net_minor >= 0),
  status text not null default 'active' check (status in ('active', 'refunded')),
  purchased_at timestamptz not null default now(),
  refunded_at timestamptz,
  check (gross_minor = commission_minor + creator_net_minor)
);

create unique index video_purchases_one_active_per_buyer_idx
  on public.video_purchases (buyer_id, video_id) where status = 'active';

create index video_purchases_creator_created_idx
  on public.video_purchases (creator_id, purchased_at desc);

create table public.video_entitlements (
  buyer_id uuid references public.profiles (id) on delete restrict,
  video_id uuid not null references public.videos (id) on delete restrict,
  purchase_id uuid not null unique references public.video_purchases (id) on delete restrict,
  guest_email_hash text check (guest_email_hash is null or guest_email_hash ~ '^[0-9a-f]{64}$'),
  guest_token_hash text unique check (guest_token_hash is null or guest_token_hash ~ '^[0-9a-f]{64}$'),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (
    (buyer_id is not null and guest_email_hash is null and guest_token_hash is null)
    or (buyer_id is null and guest_email_hash is not null and guest_token_hash is not null)
  )
);

create unique index video_entitlements_user_active_idx
  on public.video_entitlements (buyer_id, video_id)
  where buyer_id is not null and revoked_at is null;
create unique index video_entitlements_guest_active_idx
  on public.video_entitlements (guest_email_hash, video_id)
  where buyer_id is null and revoked_at is null;

create table public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.video_purchase_orders (id) on delete restrict,
  provider text not null default 'razorpay' check (provider = 'razorpay'),
  provider_transaction_id text not null unique,
  transaction_type text not null check (transaction_type in ('capture', 'refund')),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null check (status in ('verified', 'failed')),
  created_at timestamptz not null default now()
);

create table public.guest_video_purchases (
  id uuid primary key default gen_random_uuid(),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  video_id uuid not null references public.videos (id) on delete restrict,
  order_id uuid not null unique references public.guest_video_purchase_orders (id) on delete restrict,
  provider_payment_id text not null unique,
  gross_minor integer not null check (gross_minor > 0),
  commission_minor integer not null check (commission_minor >= 0),
  creator_net_minor integer not null check (creator_net_minor >= 0),
  status text not null default 'active' check (status in ('active', 'refunded')),
  purchased_at timestamptz not null default now(),
  refunded_at timestamptz,
  check (gross_minor = commission_minor + creator_net_minor)
);

create unique index guest_video_purchases_one_active_idx
  on public.guest_video_purchases (email_hash, video_id) where status = 'active';

create table public.guest_video_entitlements (
  purchase_id uuid primary key references public.guest_video_purchases (id) on delete restrict,
  video_id uuid not null references public.videos (id) on delete restrict,
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  access_token_hash text not null unique check (access_token_hash ~ '^[0-9a-f]{64}$'),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);

create unique index guest_video_entitlements_email_active_idx
  on public.guest_video_entitlements (email_hash, video_id) where revoked_at is null;

create table public.purchase_refunds (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid references public.video_purchases (id) on delete restrict,
  guest_purchase_id uuid references public.guest_video_purchases (id) on delete restrict,
  provider_refund_id text not null unique,
  amount_minor integer not null check (amount_minor > 0),
  created_at timestamptz not null default now(),
  check ((purchase_id is not null and guest_purchase_id is null) or (purchase_id is null and guest_purchase_id is not null))
);

create table public.guest_payment_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.guest_video_purchase_orders (id) on delete restrict,
  provider text not null default 'razorpay' check (provider = 'razorpay'),
  provider_transaction_id text not null unique,
  transaction_type text not null check (transaction_type in ('capture', 'refund')),
  amount_minor integer not null check (amount_minor > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null check (status in ('verified', 'failed')),
  created_at timestamptz not null default now()
);

create table public.payment_webhook_events (
  event_key text primary key,
  event_type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  processing_error text
);

create table public.creator_earnings_ledger (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete restrict,
  purchase_id uuid references public.video_purchases (id) on delete restrict,
  guest_purchase_id uuid references public.guest_video_purchases (id) on delete restrict,
  payout_id uuid,
  entry_key text not null unique,
  entry_type text not null
    check (entry_type in ('sale', 'refund', 'payout_reserve', 'payout_reversal')),
  amount_minor integer not null check (amount_minor <> 0),
  created_at timestamptz not null default now(),
  check (
    (entry_type in ('sale', 'payout_reversal') and amount_minor > 0)
    or (entry_type in ('refund', 'payout_reserve') and amount_minor < 0)
  )
  ,
  check (purchase_id is null or guest_purchase_id is null)
);

create index creator_earnings_ledger_creator_created_idx
  on public.creator_earnings_ledger (creator_id, created_at desc);

create table public.creator_payouts (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete restrict,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 128),
  amount_minor integer not null check (amount_minor > 0),
  status text not null default 'requested'
    check (status in ('requested', 'processing', 'paid', 'failed')),
  provider_reference text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (creator_id, idempotency_key)
);

create index creator_payouts_creator_created_idx
  on public.creator_payouts (creator_id, created_at desc);

alter table public.creator_earnings_ledger
  add constraint creator_earnings_ledger_payout_fk
  foreign key (payout_id) references public.creator_payouts (id) on delete restrict;

alter table public.videos enable row level security;
alter table public.video_uploads enable row level security;
alter table public.video_processing_jobs enable row level security;
alter table public.watch_history enable row level security;
alter table public.story_views enable row level security;
alter table public.video_view_events enable row level security;
alter table public.video_reports enable row level security;
alter table public.platform_settings enable row level security;
alter table public.video_purchase_orders enable row level security;
alter table public.video_purchases enable row level security;
alter table public.video_entitlements enable row level security;
alter table public.guest_video_purchase_orders enable row level security;
alter table public.guest_video_purchases enable row level security;
alter table public.guest_video_entitlements enable row level security;
alter table public.guest_payment_transactions enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.purchase_refunds enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.creator_earnings_ledger enable row level security;
alter table public.creator_payouts enable row level security;

revoke all on public.video_uploads, public.video_processing_jobs, public.video_view_events,
  public.platform_settings, public.payment_transactions, public.purchase_refunds,
  public.payment_webhook_events, public.guest_video_purchase_orders,
  public.guest_video_purchases, public.guest_video_entitlements,
  public.guest_payment_transactions from public, anon, authenticated;

revoke select (hls_key, poster_key, preview_key, source_key) on public.videos from anon, authenticated;
grant select (visibility, price_minor, preview_seconds, category, status) on public.videos to anon, authenticated;
grant update (title, description, visibility, price_minor, preview_seconds, category)
  on public.videos to authenticated;

revoke select on public.stories from anon, authenticated;
grant select (id, creator_id, media_type, created_at, expires_at) on public.stories to anon, authenticated;

grant select, insert, update, delete on public.watch_history to authenticated;
grant select, insert on public.story_views to authenticated;
grant select, insert on public.video_reports to authenticated;
grant select on public.video_purchase_orders, public.video_purchases,
  public.video_entitlements, public.creator_earnings_ledger, public.creator_payouts to authenticated;

drop policy if exists "Users update their own video metadata" on public.videos;
create policy "Users update their own video metadata"
  on public.videos for update to authenticated
  using (creator_id = (select auth.uid()))
  with check (creator_id = (select auth.uid()));

drop policy if exists "Users manage their own watch history" on public.watch_history;
create policy "Users manage their own watch history"
  on public.watch_history for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Viewers record their own story views" on public.story_views;
create policy "Viewers record their own story views"
  on public.story_views for insert to authenticated
  with check (
    viewer_id = (select auth.uid())
    and exists (
      select 1 from public.stories
      where stories.id = story_id and stories.expires_at > now()
    )
  );

drop policy if exists "Users read their own story views" on public.story_views;
create policy "Users read their own story views"
  on public.story_views for select to authenticated
  using (
    viewer_id = (select auth.uid())
    or exists (
      select 1 from public.stories
      where stories.id = story_id and stories.creator_id = (select auth.uid())
    )
  );

drop policy if exists "Users report videos" on public.video_reports;
create policy "Users report videos"
  on public.video_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()));

drop policy if exists "Users view their own reports" on public.video_reports;
create policy "Users view their own reports"
  on public.video_reports for select to authenticated
  using (reporter_id = (select auth.uid()));

drop policy if exists "Buyers read their own purchase orders" on public.video_purchase_orders;
create policy "Buyers read their own purchase orders"
  on public.video_purchase_orders for select to authenticated
  using (buyer_id = (select auth.uid()));

drop policy if exists "Buyers read their own purchases" on public.video_purchases;
create policy "Buyers read their own purchases"
  on public.video_purchases for select to authenticated
  using (buyer_id = (select auth.uid()));

drop policy if exists "Buyers read their own video entitlements" on public.video_entitlements;
create policy "Buyers read their own video entitlements"
  on public.video_entitlements for select to authenticated
  using (buyer_id = (select auth.uid()));

drop policy if exists "Creators read their earnings ledger" on public.creator_earnings_ledger;
create policy "Creators read their earnings ledger"
  on public.creator_earnings_ledger for select to authenticated
  using (creator_id = (select auth.uid()));

drop policy if exists "Creators read their payout history" on public.creator_payouts;
create policy "Creators read their payout history"
  on public.creator_payouts for select to authenticated
  using (creator_id = (select auth.uid()));

create function public.get_public_video_feed_filtered(
  p_search text,
  p_limit integer default 24,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  creator_id uuid,
  title text,
  description text,
  format text,
  duration_seconds integer,
  created_at timestamptz,
  visibility text,
  price_minor integer,
  preview_seconds integer,
  category text,
  creator_username text,
  creator_display_name text,
  creator_avatar_url text,
  like_count bigint,
  comment_count bigint,
  view_count bigint,
  viewer_liked boolean,
  viewer_saved boolean,
  viewer_purchased boolean
)
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

create function public.get_public_video_feed(
  p_limit integer default 24,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  creator_id uuid,
  title text,
  description text,
  format text,
  duration_seconds integer,
  created_at timestamptz,
  visibility text,
  price_minor integer,
  preview_seconds integer,
  category text,
  creator_username text,
  creator_display_name text,
  creator_avatar_url text,
  like_count bigint,
  comment_count bigint,
  view_count bigint,
  viewer_liked boolean,
  viewer_saved boolean,
  viewer_purchased boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select *
  from public.get_public_video_feed_filtered(null, p_limit, p_before_created_at, p_before_id);
$$;

revoke all on function public.get_public_video_feed_filtered(text, integer, timestamptz, uuid) from public;
grant execute on function public.get_public_video_feed_filtered(text, integer, timestamptz, uuid) to anon, authenticated;
revoke all on function public.get_public_video_feed(integer, timestamptz, uuid) from public;
grant execute on function public.get_public_video_feed(integer, timestamptz, uuid) to anon, authenticated;

create or replace function public.create_video_upload(
  p_video_id uuid,
  p_upload_id uuid,
  p_creator_id uuid,
  p_title text,
  p_description text,
  p_format text,
  p_duration_seconds integer,
  p_visibility text,
  p_price_minor integer,
  p_preview_seconds integer,
  p_category text,
  p_source_key text,
  p_multipart_upload_id text,
  p_total_bytes bigint,
  p_content_type text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_upload_count bigint;
  active_upload_bytes bigint;
begin
  if p_creator_id is null or p_video_id is null or p_upload_id is null
    or p_source_key is null or p_multipart_upload_id is null then
    raise exception 'invalid upload request';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_creator_id::text, 1));
  select count(*), coalesce(sum(total_bytes), 0)
    into active_upload_count, active_upload_bytes
  from public.video_uploads
  where user_id = p_creator_id
    and status in ('uploading', 'uploaded', 'processing')
    and created_at > now() - interval '24 hours';
  if active_upload_count >= 3 or active_upload_bytes + p_total_bytes > 5368709120 then
    raise exception 'upload quota exceeded';
  end if;

  insert into public.videos (
    id, creator_id, title, description, format, duration_seconds, status,
    source_key, visibility, price_minor, preview_seconds, category
  )
  values (
    p_video_id, p_creator_id, p_title, coalesce(p_description, ''), p_format,
    p_duration_seconds, 'processing', p_source_key, p_visibility, p_price_minor,
    p_preview_seconds, coalesce(nullif(p_category, ''), 'General')
  );

  insert into public.video_uploads (
    id, video_id, user_id, source_key, multipart_upload_id, total_bytes, content_type
  )
  values (
    p_upload_id, p_video_id, p_creator_id, p_source_key, p_multipart_upload_id,
    p_total_bytes, p_content_type
  );
  return p_upload_id;
end;
$$;

revoke all on function public.create_video_upload(
  uuid, uuid, uuid, text, text, text, integer, text, integer, integer, text, text, text, bigint, text
) from public, anon, authenticated;
grant execute on function public.create_video_upload(
  uuid, uuid, uuid, text, text, text, integer, text, integer, integer, text, text, text, bigint, text
) to service_role;

create or replace function public.complete_video_upload(p_upload_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_upload public.video_uploads%rowtype;
  new_job_id uuid;
begin
  select * into target_upload
  from public.video_uploads
  where id = p_upload_id
  for update;
  if not found then
    raise exception 'upload not found';
  end if;

  if target_upload.status = 'uploading' then
    update public.video_uploads
    set status = 'uploaded', updated_at = now()
    where id = target_upload.id;
  elsif target_upload.status not in ('uploaded', 'processing') then
    raise exception 'upload cannot be completed';
  end if;

  insert into public.video_processing_jobs (video_id, upload_id)
  values (target_upload.video_id, target_upload.id)
  on conflict (upload_id) do update
  set status = case
    when public.video_processing_jobs.status = 'failed' then 'queued'
    else public.video_processing_jobs.status
  end
  returning id into new_job_id;

  update public.video_uploads
  set status = 'processing', updated_at = now()
  where id = target_upload.id and status = 'uploaded';

  return new_job_id;
end;
$$;

revoke all on function public.complete_video_upload(uuid) from public, anon, authenticated;
grant execute on function public.complete_video_upload(uuid) to service_role;

create or replace function public.prepare_video_purchase(
  p_buyer_id uuid,
  p_video_id uuid,
  p_idempotency_key text
)
returns table (
  order_id uuid,
  video_id uuid,
  creator_id uuid,
  amount_minor integer,
  currency text,
  status text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_video public.videos%rowtype;
  existing_order public.video_purchase_orders%rowtype;
begin
  if p_buyer_id is null or p_video_id is null or p_idempotency_key is null
    or char_length(p_idempotency_key) not between 16 and 128 then
    raise exception 'invalid purchase request';
  end if;

  select * into target_video
  from public.videos
  where id = p_video_id and status = 'ready' and visibility = 'exclusive'
  for update;

  if not found or target_video.price_minor is null then
    raise exception 'video is not available for purchase';
  end if;
  if target_video.creator_id = p_buyer_id then
    raise exception 'creators cannot purchase their own video';
  end if;
  select o.* into existing_order
  from public.video_entitlements as e
  join public.video_purchases as p on p.id = e.purchase_id
  join public.video_purchase_orders as o on o.id = p.order_id
  where e.buyer_id = p_buyer_id and e.video_id = p_video_id and e.revoked_at is null;
  if found then
    return query
    select existing_order.id, existing_order.video_id, target_video.creator_id,
      existing_order.amount_minor, existing_order.currency, existing_order.status;
    return;
  end if;

  select * into existing_order
  from public.video_purchase_orders as o
  where o.buyer_id = p_buyer_id and o.idempotency_key = p_idempotency_key
  for update;
  if found then
    if existing_order.video_id <> p_video_id then
      raise exception 'idempotency key was already used for a different video';
    end if;
    return query
    select existing_order.id, existing_order.video_id, target_video.creator_id,
      existing_order.amount_minor, existing_order.currency, existing_order.status;
    return;
  end if;

  select * into existing_order
  from public.video_purchase_orders as o
  where o.buyer_id = p_buyer_id and o.video_id = p_video_id and o.status = 'pending'
  for update;
  if found then
    return query
    select existing_order.id, existing_order.video_id, target_video.creator_id,
      existing_order.amount_minor, existing_order.currency, existing_order.status;
    return;
  end if;

  insert into public.video_purchase_orders (
    buyer_id, video_id, idempotency_key, amount_minor
  )
  values (p_buyer_id, p_video_id, p_idempotency_key, target_video.price_minor)
  on conflict (buyer_id, idempotency_key) do nothing;

  select * into existing_order
  from public.video_purchase_orders as o
  where o.buyer_id = p_buyer_id and o.idempotency_key = p_idempotency_key;

  if existing_order.video_id <> p_video_id then
    raise exception 'idempotency key was already used for a different video';
  end if;

  return query
  select existing_order.id, existing_order.video_id, target_video.creator_id,
    existing_order.amount_minor, existing_order.currency, existing_order.status;
end;
$$;

revoke all on function public.prepare_video_purchase(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.prepare_video_purchase(uuid, uuid, text) to service_role;

create or replace function public.attach_razorpay_order(
  p_order_id uuid,
  p_provider_order_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_provider_order_id is null or char_length(p_provider_order_id) > 128 then
    raise exception 'invalid provider order';
  end if;

  update public.video_purchase_orders
  set provider_order_id = p_provider_order_id, updated_at = now()
  where id = p_order_id and status = 'pending'
    and (provider_order_id is null or provider_order_id = p_provider_order_id);

  if not found then
    raise exception 'purchase order cannot be updated';
  end if;
  return true;
end;
$$;

revoke all on function public.attach_razorpay_order(uuid, text) from public, anon, authenticated;
grant execute on function public.attach_razorpay_order(uuid, text) to service_role;

create or replace function public.finalize_razorpay_purchase(
  p_order_id uuid,
  p_provider_payment_id text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_order public.video_purchase_orders%rowtype;
  target_video public.videos%rowtype;
  commission_bps integer;
  commission_amount integer;
  creator_amount integer;
  new_purchase_id uuid;
begin
  if p_provider_payment_id is null or char_length(p_provider_payment_id) > 128 then
    raise exception 'invalid payment';
  end if;

  select * into target_order
  from public.video_purchase_orders
  where id = p_order_id
  for update;
  if not found then
    raise exception 'purchase order not found';
  end if;
  if target_order.status = 'paid' then
    select id into new_purchase_id
    from public.video_purchases
    where order_id = p_order_id and provider_payment_id = p_provider_payment_id;
    if new_purchase_id is null then
      raise exception 'purchase order was paid with another payment';
    end if;
    return new_purchase_id;
  end if;
  if target_order.status <> 'pending' or target_order.provider_order_id is null then
    raise exception 'purchase order is not payable';
  end if;

  select * into target_video
  from public.videos
  where id = target_order.video_id and status = 'ready' and visibility = 'exclusive'
  for update;
  if not found then
    raise exception 'video is no longer available';
  end if;

  select commission_basis_points into commission_bps
  from public.platform_settings where singleton = true;
  commission_bps := coalesce(commission_bps, 1000);
  commission_amount := (target_order.amount_minor * commission_bps) / 10000;
  creator_amount := target_order.amount_minor - commission_amount;
  new_purchase_id := gen_random_uuid();

  insert into public.video_purchases (
    id, buyer_id, creator_id, video_id, order_id, provider_payment_id,
    gross_minor, commission_minor, creator_net_minor
  )
  values (
    new_purchase_id, target_order.buyer_id, target_video.creator_id, target_video.id,
    target_order.id, p_provider_payment_id, target_order.amount_minor,
    commission_amount, creator_amount
  );

  insert into public.video_entitlements (buyer_id, video_id, purchase_id)
  values (target_order.buyer_id, target_video.id, new_purchase_id);

  insert into public.payment_transactions (
    order_id, provider_transaction_id, transaction_type, amount_minor, status
  )
  values (
    target_order.id, p_provider_payment_id, 'capture', target_order.amount_minor, 'verified'
  );

  if creator_amount > 0 then
    insert into public.creator_earnings_ledger (
      creator_id, purchase_id, entry_key, entry_type, amount_minor
    )
    values (
      target_video.creator_id, new_purchase_id, 'sale:' || p_provider_payment_id,
      'sale', creator_amount
    );
  end if;

  update public.video_purchase_orders
  set status = 'paid', updated_at = now()
  where id = target_order.id;

  return new_purchase_id;
end;
$$;

revoke all on function public.finalize_razorpay_purchase(uuid, text) from public, anon, authenticated;
grant execute on function public.finalize_razorpay_purchase(uuid, text) to service_role;

create or replace function public.record_razorpay_refund(
  p_provider_payment_id text,
  p_provider_refund_id text,
  p_amount_minor integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_purchase public.video_purchases%rowtype;
  target_order public.video_purchase_orders%rowtype;
  new_refund_id uuid;
  refunded_before integer;
  creator_clawback integer;
begin
  if p_amount_minor <= 0 or p_provider_refund_id is null
    or char_length(p_provider_refund_id) > 128 then
    raise exception 'invalid refund';
  end if;

  select * into target_purchase
  from public.video_purchases
  where provider_payment_id = p_provider_payment_id
  for update;
  if not found then
    raise exception 'purchase not found';
  end if;

  select * into target_order
  from public.video_purchase_orders
  where id = target_purchase.order_id
  for update;

  select id into new_refund_id
  from public.purchase_refunds
  where provider_refund_id = p_provider_refund_id;
  if new_refund_id is not null then
    return new_refund_id;
  end if;
  if target_purchase.status <> 'active' then
    raise exception 'only refunds of an active purchase are supported';
  end if;

  select coalesce(sum(amount_minor), 0)::integer into refunded_before
  from public.purchase_refunds
  where purchase_id = target_purchase.id;
  if p_amount_minor > target_purchase.gross_minor - refunded_before then
    raise exception 'refund amount exceeds the remaining purchase balance';
  end if;
  creator_clawback :=
    ((target_purchase.creator_net_minor::bigint * (refunded_before + p_amount_minor)) / target_purchase.gross_minor)
    - ((target_purchase.creator_net_minor::bigint * refunded_before) / target_purchase.gross_minor);

  new_refund_id := gen_random_uuid();
  insert into public.purchase_refunds (id, purchase_id, provider_refund_id, amount_minor)
  values (new_refund_id, target_purchase.id, p_provider_refund_id, p_amount_minor);
  insert into public.payment_transactions (
    order_id, provider_transaction_id, transaction_type, amount_minor, status
  )
  values (target_order.id, p_provider_refund_id, 'refund', p_amount_minor, 'verified');
  if refunded_before + p_amount_minor = target_purchase.gross_minor then
    update public.video_purchases
    set status = 'refunded', refunded_at = now()
    where id = target_purchase.id;
    update public.video_entitlements
    set revoked_at = now()
    where purchase_id = target_purchase.id and revoked_at is null;
    update public.video_purchase_orders
    set status = 'refunded', updated_at = now()
    where id = target_order.id;
  end if;
  if creator_clawback > 0 then
    insert into public.creator_earnings_ledger (
      creator_id, purchase_id, entry_key, entry_type, amount_minor
    )
    values (
      target_purchase.creator_id, target_purchase.id, 'refund:' || p_provider_refund_id,
      'refund', -creator_clawback
    );
  end if;
  return new_refund_id;
end;
$$;

revoke all on function public.record_razorpay_refund(text, text, integer) from public, anon, authenticated;
grant execute on function public.record_razorpay_refund(text, text, integer) to service_role;

create or replace function public.reserve_creator_payout(
  p_creator_id uuid,
  p_amount_minor integer,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_payout public.creator_payouts%rowtype;
  available_minor bigint;
  new_payout_id uuid;
begin
  if p_creator_id is null or p_amount_minor <= 0 or p_idempotency_key is null
    or char_length(p_idempotency_key) not between 16 and 128 then
    raise exception 'invalid payout request';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_creator_id::text, 0));
  select * into existing_payout
  from public.creator_payouts
  where creator_id = p_creator_id and idempotency_key = p_idempotency_key;
  if found then
    if existing_payout.amount_minor <> p_amount_minor then
      raise exception 'idempotency key was already used for a different payout amount';
    end if;
    return existing_payout.id;
  end if;

  select coalesce(sum(amount_minor), 0) into available_minor
  from public.creator_earnings_ledger
  where creator_id = p_creator_id;
  if p_amount_minor > available_minor then
    raise exception 'insufficient available earnings';
  end if;

  new_payout_id := gen_random_uuid();
  insert into public.creator_payouts (
    id, creator_id, idempotency_key, amount_minor
  )
  values (new_payout_id, p_creator_id, p_idempotency_key, p_amount_minor);

  insert into public.creator_earnings_ledger (
    creator_id, payout_id, entry_key, entry_type, amount_minor
  )
  values (
    p_creator_id, new_payout_id, 'payout:' || new_payout_id::text,
    'payout_reserve', -p_amount_minor
  );
  return new_payout_id;
end;
$$;

revoke all on function public.reserve_creator_payout(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.reserve_creator_payout(uuid, integer, text) to service_role;

create or replace function public.get_public_stories()
returns table (
  id uuid,
  creator_id uuid,
  media_type text,
  created_at timestamptz,
  expires_at timestamptz,
  username text,
  display_name text,
  avatar_url text,
  viewer_viewed boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.creator_id, s.media_type, s.created_at, s.expires_at,
    p.username, p.display_name, p.avatar_url,
    exists (
      select 1 from public.story_views as sv
      where sv.story_id = s.id and sv.viewer_id = auth.uid()
    )
  from public.stories as s
  join public.profiles as p on p.id = s.creator_id
  where s.expires_at > now()
  order by s.created_at desc
  limit 100;
$$;

revoke all on function public.get_public_stories() from public;
grant execute on function public.get_public_stories() to anon, authenticated;

create or replace function public.get_creator_dashboard()
returns table (
  total_uploads bigint,
  public_videos bigint,
  exclusive_videos bigint,
  total_views bigint,
  purchases bigint,
  gross_sales_minor bigint,
  platform_fees_minor bigint,
  refunds_minor bigint,
  net_earnings_minor bigint,
  available_balance_minor bigint,
  pending_payout_minor bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with video_summary as (
    select
      count(*) as total_uploads,
      count(*) filter (where v.status = 'ready' and v.visibility = 'public') as public_videos,
      count(*) filter (where v.status = 'ready' and v.visibility = 'exclusive') as exclusive_videos
    from public.videos as v
    where v.creator_id = auth.uid()
  ),
  view_summary as (
    select count(*) as total_views
    from public.video_view_events as ve
    join public.videos as v on v.id = ve.video_id
    where v.creator_id = auth.uid()
  ),
  sales_summary as (
    select
      count(*) as purchases,
      coalesce(sum(p.gross_minor), 0) as gross_sales_minor,
      coalesce(sum(p.commission_minor), 0) as platform_fees_minor,
      coalesce(sum((
        select sum(r.amount_minor)
        from public.purchase_refunds as r
        where r.purchase_id = p.id
      )), 0) as refunds_minor
    from public.video_purchases as p
    where p.creator_id = auth.uid()
  ),
  ledger_summary as (
    select
      coalesce(sum(l.amount_minor) filter (
        where l.entry_type in ('sale', 'refund', 'payout_reversal')
      ), 0) as net_earnings_minor,
      coalesce(sum(l.amount_minor), 0) as available_balance_minor,
      coalesce(-sum(l.amount_minor) filter (
        where l.entry_type = 'payout_reserve' and payout.status in ('requested', 'processing')
      ), 0) as pending_payout_minor
    from public.creator_earnings_ledger as l
    left join public.creator_payouts as payout on payout.id = l.payout_id
    where l.creator_id = auth.uid()
  )
  select
    video_summary.total_uploads,
    video_summary.public_videos,
    video_summary.exclusive_videos,
    view_summary.total_views,
    sales_summary.purchases,
    sales_summary.gross_sales_minor,
    sales_summary.platform_fees_minor,
    sales_summary.refunds_minor,
    ledger_summary.net_earnings_minor,
    ledger_summary.available_balance_minor,
    ledger_summary.pending_payout_minor
  from video_summary, view_summary, sales_summary, ledger_summary;
$$;

revoke all on function public.get_creator_dashboard() from public, anon, authenticated;
grant execute on function public.get_creator_dashboard() to authenticated;

revoke all on public.video_purchase_orders, public.video_purchases, public.video_entitlements,
  public.guest_video_purchase_orders, public.guest_video_purchases,
  public.guest_video_entitlements, public.guest_payment_transactions,
  public.creator_earnings_ledger, public.creator_payouts from public, anon, authenticated;
grant select on public.video_purchase_orders, public.video_purchases, public.video_entitlements,
  public.creator_earnings_ledger, public.creator_payouts to authenticated;

grant all on public.profiles, public.videos, public.video_likes, public.comments,
  public.follows, public.saved_videos, public.stories, public.video_uploads,
  public.video_processing_jobs, public.watch_history, public.story_views,
  public.video_view_events, public.video_reports, public.platform_settings,
  public.guest_video_purchase_orders, public.guest_video_purchases,
  public.guest_video_entitlements, public.guest_payment_transactions,
  public.video_purchase_orders, public.video_purchases, public.video_entitlements,
  public.payment_transactions, public.purchase_refunds, public.payment_webhook_events,
  public.creator_earnings_ledger, public.creator_payouts to service_role;

notify pgrst, 'reload schema';
