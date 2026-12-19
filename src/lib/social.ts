import type { SupabaseClient } from '@supabase/supabase-js'

export type PublicVideo = {
  id: string
  creatorId: string
  creator: string
  handle: string
  avatar: string
  title: string
  description: string
  format: 'short' | 'long'
  durationSeconds: number
  createdAt: string
  visibility: 'public' | 'exclusive'
  priceMinor: number | null
  previewSeconds: number
  category: string
  likes: number
  comments: number
  views: number
  likedByMe: boolean
  savedByMe: boolean
  followedByMe: boolean
  purchasedByMe: boolean
  isDemo: false
}

export type VideoComment = {
  id: string
  authorId: string
  username: string
  displayName: string
  avatarUrl: string
  body: string
  createdAt: string
  parentCommentId: string | null
}

export type PublicStory = {
  id: string
  creatorId: string
  username: string
  displayName: string
  avatarUrl: string
  mediaType: 'image' | 'video'
  mediaUrl: string
  expiresAt: string
  viewerViewed: boolean
}

export type CreatorDashboardStats = {
  totalUploads: number
  publicVideos: number
  exclusiveVideos: number
  totalViews: number
  purchases: number
  grossSalesMinor: number
  platformFeesMinor: number
  refundsMinor: number
  netEarningsMinor: number
  availableBalanceMinor: number
  pendingPayoutMinor: number
}

export type CreatorPayout = {
  id: string
  amountMinor: number
  status: string
  createdAt: string
}

export type PublicCreator = {
  id: string
  username: string
  displayName: string
  avatarUrl: string
  bio: string
  verifiedUntil: string | null
  pinnedVideoId: string | null
}

export type CreatorBadge = Pick<PublicCreator, 'verifiedUntil' | 'pinnedVideoId'>

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The server returned an invalid response.')
  }
  return value as Record<string, unknown>
}

function stringField(source: Record<string, unknown>, key: string, optional = false): string {
  const value = source[key]
  if (typeof value === 'string') return value
  if (optional && value === null) return ''
  throw new Error(`The server response is missing ${key}.`)
}

function numberField(source: Record<string, unknown>, key: string, nullable = false): number | null {
  const value = source[key]
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (nullable && value === null) return null
  throw new Error(`The server response has an invalid ${key}.`)
}

function booleanField(source: Record<string, unknown>, key: string): boolean {
  const value = source[key]
  if (typeof value === 'boolean') return value
  throw new Error(`The server response has an invalid ${key}.`)
}

function parseVideo(value: unknown): PublicVideo {
  const row = record(value)
  const format = stringField(row, 'format')
  const visibility = stringField(row, 'visibility')
  if (format !== 'short' && format !== 'long') throw new Error('The server returned an unsupported video format.')
  if (visibility !== 'public' && visibility !== 'exclusive') throw new Error('The server returned an invalid visibility setting.')
  const username = stringField(row, 'creator_username')
  const displayName = stringField(row, 'creator_display_name', true)

  return {
    id: stringField(row, 'id'),
    creatorId: stringField(row, 'creator_id'),
    creator: displayName || username,
    handle: `@${username}`,
    avatar: stringField(row, 'creator_avatar_url', true),
    title: stringField(row, 'title'),
    description: stringField(row, 'description', true),
    format,
    durationSeconds: numberField(row, 'duration_seconds') ?? 0,
    createdAt: stringField(row, 'created_at'),
    visibility,
    priceMinor: numberField(row, 'price_minor', true),
    previewSeconds: numberField(row, 'preview_seconds') ?? 0,
    category: stringField(row, 'category'),
    likes: numberField(row, 'like_count') ?? 0,
    comments: numberField(row, 'comment_count') ?? 0,
    views: numberField(row, 'view_count') ?? 0,
    likedByMe: booleanField(row, 'viewer_liked'),
    savedByMe: booleanField(row, 'viewer_saved'),
    followedByMe: false,
    purchasedByMe: booleanField(row, 'viewer_purchased'),
    isDemo: false,
  }
}

export async function loadPublicFeed(
  client: SupabaseClient,
  cursor?: { createdAt: string; id: string },
  search = '',
): Promise<PublicVideo[]> {
  const { data, error } = await client.rpc('get_public_video_feed_filtered', {
    p_search: search.trim() || null,
    p_limit: 24,
    p_before_created_at: cursor?.createdAt ?? null,
    p_before_id: cursor?.id ?? null,
  })
  if (error) throw new Error(`Could not load videos: ${error.message}`)
  if (!Array.isArray(data)) throw new Error('The video feed returned an invalid response.')
  return data.map(parseVideo)
}

export async function loadPublicVideoById(client: SupabaseClient, videoId: string): Promise<PublicVideo | null> {
  const { data, error } = await client.rpc('get_public_video_by_id', { p_video_id: videoId })
  if (error) throw new Error('Could not open the shared video.')
  return Array.isArray(data) && data.length ? parseVideo(data[0]) : null
}

export async function loadFollowedCreatorIds(
  client: SupabaseClient,
  userId: string,
): Promise<Set<string>> {
  const { data, error } = await client
    .from('follows')
    .select('followed_id')
    .eq('follower_id', userId)
  if (error) throw new Error(`Could not load followed creators: ${error.message}`)
  return new Set((data ?? []).map((row) => row.followed_id))
}

export async function loadCreatorDashboard(client: SupabaseClient): Promise<CreatorDashboardStats> {
  const { data, error } = await client.rpc('get_creator_dashboard')
  if (error) throw new Error(`Could not load creator earnings: ${error.message}`)
  if (!Array.isArray(data) || data.length !== 1) throw new Error('The creator dashboard response was invalid.')
  const row = record(data[0])
  return {
    totalUploads: numberField(row, 'total_uploads') ?? 0,
    publicVideos: numberField(row, 'public_videos') ?? 0,
    exclusiveVideos: numberField(row, 'exclusive_videos') ?? 0,
    totalViews: numberField(row, 'total_views') ?? 0,
    purchases: numberField(row, 'purchases') ?? 0,
    grossSalesMinor: numberField(row, 'gross_sales_minor') ?? 0,
    platformFeesMinor: numberField(row, 'platform_fees_minor') ?? 0,
    refundsMinor: numberField(row, 'refunds_minor') ?? 0,
    netEarningsMinor: numberField(row, 'net_earnings_minor') ?? 0,
    availableBalanceMinor: numberField(row, 'available_balance_minor') ?? 0,
    pendingPayoutMinor: numberField(row, 'pending_payout_minor') ?? 0,
  }
}

export async function loadCreatorPayoutHistory(client: SupabaseClient): Promise<CreatorPayout[]> {
  const { data, error } = await client
    .from('creator_payouts')
    .select('id, amount_minor, status, created_at')
    .order('created_at', { ascending: false })
    .limit(10)
  if (error) throw new Error(`Could not load payout history: ${error.message}`)
  if (!Array.isArray(data)) throw new Error('The payout history response was invalid.')
  return data.map((value) => {
    const row = record(value)
    return {
      id: stringField(row, 'id'),
      amountMinor: numberField(row, 'amount_minor') ?? 0,
      status: stringField(row, 'status'),
      createdAt: stringField(row, 'created_at'),
    }
  })
}

export async function loadPublicStories(
  client: SupabaseClient,
  apiBase: string,
): Promise<PublicStory[]> {
  const { data, error } = await client.rpc('get_public_stories')
  if (error) throw new Error(`Could not load stories: ${error.message}`)
  if (!Array.isArray(data)) throw new Error('The stories response was invalid.')
  return data.map((value) => {
    const row = record(value)
    const mediaType = stringField(row, 'media_type')
    if (mediaType !== 'image' && mediaType !== 'video') throw new Error('The stories response has an invalid media type.')
    const id = stringField(row, 'id')
    return {
      id,
      creatorId: stringField(row, 'creator_id'),
      username: stringField(row, 'username'),
      displayName: stringField(row, 'display_name', true),
      avatarUrl: stringField(row, 'avatar_url', true),
      mediaType,
      mediaUrl: apiBase ? `${apiBase}/v1/stories/${id}/media` : '',
      expiresAt: stringField(row, 'expires_at'),
      viewerViewed: booleanField(row, 'viewer_viewed'),
    }
  })
}

function parseComment(value: unknown): VideoComment {
  const row = record(value)
  const profilesValue = row.profiles
  const profile = record(Array.isArray(profilesValue) ? profilesValue[0] : profilesValue)
  return {
    id: stringField(row, 'id'),
    authorId: stringField(row, 'author_id'),
    username: stringField(profile, 'username'),
    displayName: stringField(profile, 'display_name', true),
    avatarUrl: stringField(profile, 'avatar_url', true),
    body: stringField(row, 'body'),
    createdAt: stringField(row, 'created_at'),
    parentCommentId: typeof row.parent_comment_id === 'string' ? row.parent_comment_id : null,
  }
}

export async function loadComments(client: SupabaseClient, videoId: string): Promise<VideoComment[]> {
  const { data, error } = await client
    .from('comments')
    .select('id, author_id, body, created_at, parent_comment_id, profiles(username, display_name, avatar_url)')
    .eq('video_id', videoId)
    .order('created_at', { ascending: true })
    .limit(100)
  if (error) throw new Error(`Could not load comments: ${error.message}`)
  if (!Array.isArray(data)) throw new Error('The comments response was invalid.')
  return data.map(parseComment)
}

export async function addComment(
  client: SupabaseClient,
  videoId: string,
  authorId: string,
  body: string,
  parentCommentId: string | null = null,
): Promise<VideoComment> {
  const { data, error } = await client
    .from('comments')
    .insert({ video_id: videoId, author_id: authorId, body, parent_comment_id: parentCommentId })
    .select('id, author_id, body, created_at, parent_comment_id, profiles(username, display_name, avatar_url)')
    .single()
  if (error) throw new Error(`Could not post comment: ${error.message}`)
  return parseComment(data)
}

export async function setVideoLiked(
  client: SupabaseClient,
  videoId: string,
  userId: string,
  liked: boolean,
): Promise<void> {
  const result = liked
    ? await client.from('video_likes').insert({ video_id: videoId, user_id: userId })
    : await client.from('video_likes').delete().eq('video_id', videoId).eq('user_id', userId)
  if (result.error) throw new Error(`Could not update like: ${result.error.message}`)
}

export async function setVideoSaved(
  client: SupabaseClient,
  videoId: string,
  userId: string,
  saved: boolean,
): Promise<void> {
  const result = saved
    ? await client.from('saved_videos').insert({ video_id: videoId, user_id: userId })
    : await client.from('saved_videos').delete().eq('video_id', videoId).eq('user_id', userId)
  if (result.error) throw new Error(`Could not update saved video: ${result.error.message}`)
}

export async function setCreatorFollowed(
  client: SupabaseClient,
  creatorId: string,
  userId: string,
  followed: boolean,
): Promise<void> {
  const result = followed
    ? await client.from('follows').insert({ follower_id: userId, followed_id: creatorId })
    : await client.from('follows').delete().eq('follower_id', userId).eq('followed_id', creatorId)
  if (result.error) throw new Error(`Could not update follow: ${result.error.message}`)
}

export async function recordStoryView(client: SupabaseClient, storyId: string, userId: string): Promise<void> {
  const { data, error: lookupError } = await client
    .from('story_views')
    .select('story_id')
    .eq('story_id', storyId)
    .eq('viewer_id', userId)
    .maybeSingle()
  if (lookupError) throw new Error(`Could not check story view: ${lookupError.message}`)
  if (data) return
  const { error } = await client.from('story_views').insert({ story_id: storyId, viewer_id: userId })
  if (error && error.code !== '23505') throw new Error(`Could not record story view: ${error.message}`)
}

export async function loadPublicCreator(
  client: SupabaseClient,
  creatorId: string,
): Promise<PublicCreator> {
  const { data, error } = await client
    .from('profiles')
    .select('id, username, display_name, avatar_url, bio, verified_until, pinned_video_id')
    .eq('id', creatorId)
    .maybeSingle()
  if (error) throw new Error(`Could not load creator profile: ${error.message}`)
  if (!data) throw new Error('This creator profile could not be found.')
  const row = record(data)
  return {
    id: stringField(row, 'id'),
    username: stringField(row, 'username'),
    displayName: stringField(row, 'display_name', true),
    avatarUrl: stringField(row, 'avatar_url', true),
    bio: stringField(row, 'bio', true),
    verifiedUntil: typeof row.verified_until === 'string' ? row.verified_until : null,
    pinnedVideoId: typeof row.pinned_video_id === 'string' ? row.pinned_video_id : null,
  }
}

export async function loadWatchHistoryIds(
  client: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const { data, error } = await client
    .from('watch_history')
    .select('video_id')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(50)
  if (error) throw new Error(`Could not load watch history: ${error.message}`)
  if (!Array.isArray(data)) throw new Error('The watch history response was invalid.')
  return data
    .map((value) => record(value))
    .map((row) => typeof row.video_id === 'string' ? row.video_id : '')
    .filter(Boolean)
}

export async function saveWatchHistory(
  client: SupabaseClient,
  userId: string,
  videoId: string,
  positionSeconds: number,
  completed: boolean,
): Promise<void> {
  const { error } = await client
    .from('watch_history')
    .upsert({
      user_id: userId,
      video_id: videoId,
      position_seconds: Math.max(0, Math.floor(positionSeconds)),
      completed,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,video_id' })
  if (error) throw new Error(`Could not save watch history: ${error.message}`)
}

export function compactCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`
}

export async function loadCreatorBadges(client: SupabaseClient, creatorIds: string[]): Promise<Map<string, CreatorBadge>> {
  const ids = [...new Set(creatorIds)]
  const result = new Map<string, CreatorBadge>()
  for (let offset = 0; offset < ids.length; offset += 50) {
    const { data, error } = await client.from('profiles')
      .select('id, verified_until, pinned_video_id').in('id', ids.slice(offset, offset + 50))
    if (error) throw new Error('Could not load creator badges.')
    for (const row of data ?? []) result.set(row.id, {
      verifiedUntil: typeof row.verified_until === 'string' ? row.verified_until : null,
      pinnedVideoId: typeof row.pinned_video_id === 'string' ? row.pinned_video_id : null,
    })
  }
  return result
}

export async function loadPublicCreatorVideos(
  client: SupabaseClient, creatorId: string, before?: { createdAt: string; id: string },
): Promise<PublicVideo[]> {
  const { data, error } = await client.rpc('get_public_creator_videos', {
    p_creator_id: creatorId, p_limit: 24,
    p_before_created_at: before?.createdAt ?? null, p_before_id: before?.id ?? null,
  })
  if (error || !Array.isArray(data)) throw new Error('Could not load creator videos.')
  return data.map(parseVideo)
}

export async function setPinnedVideo(client: SupabaseClient, videoId: string | null): Promise<void> {
  const { error } = await client.rpc('set_pinned_video', { p_video_id: videoId })
  if (error) throw new Error('Could not update pinned video.')
}

export async function deleteComment(client: SupabaseClient, commentId: string): Promise<void> {
  const { data, error } = await client.from('comments').delete().eq('id', commentId).select('id')
  if (error || !Array.isArray(data) || data.length !== 1) throw new Error('You cannot delete this comment.')
}

export type CreatorVideoStage = 'uploading' | 'preparing' | 'queued' | 'processing' | 'ready' | 'failed' | 'review'
export type CreatorVideoItem = {
  id: string
  title: string
  createdAt: string
  durationSeconds: number
  visibility: 'public' | 'exclusive'
  stage: CreatorVideoStage
}

export async function loadMyVideos(client: SupabaseClient, before?: { createdAt: string; id: string }): Promise<CreatorVideoItem[]> {
  const { data, error } = await client.rpc('get_my_videos', {
    p_limit: 24,
    p_before_created_at: before?.createdAt ?? null,
    p_before_id: before?.id ?? null,
  })
  if (error || !Array.isArray(data)) throw new Error('Could not load your videos.')
  return data.map(value => {
    const row = record(value)
    const stage = stringField(row, 'stage')
    const visibility = stringField(row, 'visibility')
    if (stage !== 'uploading' && stage !== 'preparing' && stage !== 'queued' && stage !== 'processing' && stage !== 'ready' && stage !== 'failed' && stage !== 'review') throw new Error('Invalid video status.')
    if (visibility !== 'public' && visibility !== 'exclusive') throw new Error('Invalid video visibility.')
    return {
      id: stringField(row, 'id'), title: stringField(row, 'title'),
      createdAt: stringField(row, 'created_at'), durationSeconds: numberField(row, 'duration_seconds') ?? 0,
      visibility, stage,
    }
  })
}
