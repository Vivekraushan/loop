import { moderationRoute } from './moderation.ts'
import {
  ApiError,
  allowedOrigins,
  asRecord,
  asRows,
  authUser,
  base64UrlDecode,
  base64UrlEncode,
  constantTimeEqual,
  dbRequest,
  hmacHex,
  headersForCors,
  jsonResponse,
  requestJson,
  requiredEnv,
  requiredString,
  uuid,
  type Env,
  type QueueBatch,
  type QueueMessage,
  type UploadedPart,
} from './shared'
import {
  canReadMediaAsset,
  paymentsEnabled,
  playbackModeForViewer,
} from './media-authorization'

type VideoRow = {
  id: string
  creator_id: string
  status: string
  visibility: string
  hls_key: string | null
  preview_key: string | null
  poster_key: string | null
  source_key: string | null
  format: string
  duration_seconds: number
  preview_seconds: number
  price_minor: number | null
}

type WorkerContext = { waitUntil(promise: Promise<unknown>): void }

type PlaybackClaims = {
  videoId: string
  userId: string | null
  mode: 'full' | 'preview'
  rootKey: string
  expiresAt: number
}

function isVideoRow(value: Record<string, unknown>): value is Record<string, unknown> & VideoRow {
  return (
    typeof value.id === 'string' &&
    typeof value.creator_id === 'string' &&
    typeof value.status === 'string' &&
    typeof value.visibility === 'string' &&
    typeof value.format === 'string' &&
    typeof value.duration_seconds === 'number' &&
    typeof value.preview_seconds === 'number' &&
    (value.hls_key === null || typeof value.hls_key === 'string') &&
    (value.preview_key === null || typeof value.preview_key === 'string') &&
    (value.poster_key === null || typeof value.poster_key === 'string') &&
    (value.source_key === null || typeof value.source_key === 'string') &&
    (value.price_minor === null || typeof value.price_minor === 'number')
  )
}

function videoFrom(value: unknown): VideoRow {
  const row = asRecord(value)
  if (!isVideoRow(row)) throw new ApiError('Video metadata is invalid.', 502, 'invalid_video_metadata')
  return row
}

async function loadVideo(env: Env, videoId: string): Promise<VideoRow> {
  if (!uuid(videoId)) throw new ApiError('Video not found.', 404, 'not_found')
  const rows = asRows(await dbRequest(
    env,
    `videos?select=id,creator_id,status,visibility,hls_key,preview_key,poster_key,source_key,format,duration_seconds,preview_seconds,price_minor&id=eq.${encodeURIComponent(videoId)}&limit=1`,
  ))
  if (!rows[0]) throw new ApiError('Video not found.', 404, 'not_found')
  return videoFrom(rows[0])
}

async function userHasEntitlement(env: Env, userId: string, videoId: string): Promise<boolean> {
  const rows = asRows(await dbRequest(
    env,
    `video_entitlements?select=buyer_id&buyer_id=eq.${encodeURIComponent(userId)}&video_id=eq.${encodeURIComponent(videoId)}&revoked_at=is.null&limit=1`,
  ))
  return rows.length > 0
}

async function recordVideoView(request: Request, env: Env, video: VideoRow, user: { id: string } | null): Promise<void> {
  const viewDate = new Date().toISOString().slice(0, 10)
  let visitorHash: string | null = null
  if (!user) {
    const secret = requiredEnv(env.PLAYBACK_TOKEN_SECRET, 'PLAYBACK_TOKEN_SECRET')
    const address = request.headers.get('CF-Connecting-IP') ?? 'unknown-client'
    const agent = request.headers.get('User-Agent') ?? ''
    visitorHash = await hmacHex(secret, `${address}:${agent}:${video.id}:${viewDate}`)
  }
  try {
    await dbRequest(env, 'video_view_events', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        video_id: video.id,
        viewer_id: user?.id ?? null,
        visitor_hash: visitorHash,
        view_date: viewDate,
      }),
    })
  } catch (error: unknown) {
    console.warn('Could not record video view', error instanceof ApiError ? error.code : 'database_error')
  }
}

function mediaBucket(env: Env) {
  if (!env.MEDIA) throw new ApiError('R2 media storage is not configured.', 503, 'storage_unavailable')
  return env.MEDIA
}

async function enforceRateLimit(
  request: Request,
  env: Env,
  scope: string,
  userId?: string,
): Promise<void> {
  if (!env.RATE_LIMITER) throw new ApiError('API rate limiting is not configured.', 503, 'rate_limit_unavailable')
  const secret = requiredEnv(env.PLAYBACK_TOKEN_SECRET, 'PLAYBACK_TOKEN_SECRET')
  const identity = userId ?? request.headers.get('CF-Connecting-IP') ?? 'unknown-client'
  const key = await hmacHex(secret, `${scope}:${identity}`)
  const result = await env.RATE_LIMITER.limit({ key })
  if (!result.success) throw new ApiError('Too many requests. Wait a moment and try again.', 429, 'rate_limited')
}

function limitStream(body: ReadableStream<Uint8Array>, maximumBytes: number): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let total = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
          return
        }
        total += value.byteLength
        if (total > maximumBytes) {
          await reader.cancel()
          controller.error(new ApiError('Upload part is larger than 100 MB.', 413, 'payload_too_large'))
          return
        }
        controller.enqueue(value)
      } catch (error: unknown) {
        controller.error(error)
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

async function readLimitedBody(request: Request | Response, maximumBytes: number): Promise<Uint8Array> {
  if (!request.body) throw new ApiError('Request body is missing.')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maximumBytes) {
        await reader.cancel()
        throw new ApiError('Upload is too large.', 413, 'payload_too_large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function signPlaybackToken(env: Env, claims: PlaybackClaims): Promise<string> {
  const secret = requiredEnv(env.PLAYBACK_TOKEN_SECRET, 'PLAYBACK_TOKEN_SECRET')
  if (secret.length < 32) throw new ApiError('Playback signing secret is too short.', 503, 'service_unavailable')
  const payload = base64UrlEncode(JSON.stringify(claims))
  return `${payload}.${await hmacHex(secret, payload)}`
}

async function verifyPlaybackToken(env: Env, value: string): Promise<PlaybackClaims> {
  const secret = requiredEnv(env.PLAYBACK_TOKEN_SECRET, 'PLAYBACK_TOKEN_SECRET')
  const [payload, signature, extra] = value.split('.')
  if (!payload || !signature || extra) throw new ApiError('Playback link is invalid.', 401, 'invalid_playback_token')
  const expected = await hmacHex(secret, payload)
  if (!constantTimeEqual(signature.toLowerCase(), expected)) {
    throw new ApiError('Playback link is invalid.', 401, 'invalid_playback_token')
  }
  let claims: unknown
  try {
    claims = JSON.parse(base64UrlDecode(payload)) as unknown
  } catch {
    throw new ApiError('Playback link is invalid.', 401, 'invalid_playback_token')
  }
  const record = asRecord(claims)
  if (
    typeof record.videoId !== 'string' ||
    (record.userId !== null && typeof record.userId !== 'string') ||
    (record.mode !== 'full' && record.mode !== 'preview') ||
    typeof record.rootKey !== 'string' ||
    typeof record.expiresAt !== 'number' ||
    record.expiresAt <= Math.floor(Date.now() / 1000)
  ) {
    throw new ApiError('Playback link has expired. Reopen the video to continue.', 401, 'playback_expired')
  }
  return record as PlaybackClaims
}

function encodePath(path: string): string {
  return path.split('/').map((part) => encodeURIComponent(part)).join('/')
}

function normalizeRelativePath(path: string): string {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('?') || path.includes('#')) {
    throw new ApiError('Invalid media path.', 400, 'invalid_media_path')
  }
  const segments: string[] = []
  for (const segment of path.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throw new ApiError('Invalid media path.', 400, 'invalid_media_path')
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  if (segments.length === 0) throw new ApiError('Invalid media path.', 400, 'invalid_media_path')
  return segments.join('/')
}

function resolvePlaylistPath(currentPath: string, uri: string): string {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/|\/\/)/i.test(uri)) {
    throw new ApiError('External media references are not allowed.', 502, 'invalid_playlist')
  }
  const cleanUri = uri.split(/[?#]/, 1)[0]
  const base = currentPath.split('/').slice(0, -1)
  return normalizeRelativePath([...base, cleanUri].filter(Boolean).join('/'))
}

function playlistMediaUrl(
  request: Request,
  videoId: string,
  mode: PlaybackClaims['mode'],
  path: string,
  token: string,
): string {
  const url = new URL(request.url)
  url.pathname = `/v1/media/${encodeURIComponent(videoId)}/${mode}/${encodePath(path)}`
  url.search = `?token=${encodeURIComponent(token)}`
  return url.href
}

function rewritePlaylist(
  content: string,
  request: Request,
  claims: PlaybackClaims,
  token: string,
  currentPath: string,
): string {
  return content.split(/\r?\n/).map((line) => {
    if (!line) return line
    if (line.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => {
        const path = resolvePlaylistPath(currentPath, uri)
        return `URI="${playlistMediaUrl(request, claims.videoId, claims.mode, path, token)}"`
      })
    }
    return playlistMediaUrl(
      request,
      claims.videoId,
      claims.mode,
      resolvePlaylistPath(currentPath, line.trim()),
      token,
    )
  }).join('\n')
}

async function getPlayback(request: Request, env: Env, videoId: string, ctx: WorkerContext): Promise<Response> {
  const user = await authUser(request, env, true)
  await enforceRateLimit(request, env, 'playback-init', user?.id)
  const video = await loadVideo(env, videoId)
  if (video.status !== 'ready') throw new ApiError('This video is not ready to play.', 409, 'video_not_ready')

  const previewOnly = new URL(request.url).searchParams.get('preview') === '1'
  // Explicit previews are never full access, even for an entitled viewer.
  const entitled = !previewOnly && video.visibility === 'exclusive' && user && user.id !== video.creator_id
    ? await userHasEntitlement(env, user.id, video.id)
    : false
  const mode = previewOnly ? 'preview' : playbackModeForViewer(
    video.visibility === 'exclusive' ? 'exclusive' : 'public',
    user?.id ?? null,
    video.creator_id,
    entitled,
  )
  const rootKey = mode === 'preview' ? video.preview_key : video.hls_key
  if (!rootKey) {
    throw new ApiError(
      mode === 'preview' ? 'A preview is not available for this video yet.' : 'The video stream is unavailable.',
      404,
      'media_not_found',
    )
  }
  const token = await signPlaybackToken(env, {
    videoId: video.id,
    userId: user?.id ?? null,
    mode,
    rootKey,
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  })
  const manifestPath = rootKey.split('/').pop()
  if (!manifestPath) throw new ApiError('The video stream is unavailable.', 404, 'media_not_found')
  const manifestUrl = new URL(
    `/v1/media/${encodeURIComponent(video.id)}/${mode}/${encodePath(manifestPath)}?token=${encodeURIComponent(token)}`,
    request.url,
  )
  // Analytics is best effort and must not delay a usable, authorized manifest.
  // Keep the Worker alive for the existing deduplicated view write.
  ctx.waitUntil(recordVideoView(request, env, video, user).catch(() => {
    console.warn('Could not record video view', 'analytics_error')
  }))
  return jsonResponse(request, env, 200, {
    manifestUrl: manifestUrl.href,
    expiresInSeconds: 600,
    preview: mode === 'preview',
  })
}

function contentTypeForAsset(key: string): string {
  const extension = key.split('.').pop()?.toLowerCase()
  if (extension === 'm3u8') return 'application/vnd.apple.mpegurl'
  if (extension === 'ts') return 'video/mp2t'
  if (extension === 'm4s' || extension === 'mp4') return 'video/mp4'
  if (extension === 'vtt') return 'text/vtt; charset=utf-8'
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'png') return 'image/png'
  if (extension === 'webp') return 'image/webp'
  return 'application/octet-stream'
}

async function getMediaAsset(
  request: Request,
  env: Env,
  videoId: string,
  mode: string,
  encodedPath: string,
): Promise<Response> {
  const url = new URL(request.url)
  const token = url.searchParams.get('token')
  if (!token) throw new ApiError('Playback link is missing.', 401, 'invalid_playback_token')
  const claims = await verifyPlaybackToken(env, token)
  if (claims.videoId !== videoId || claims.mode !== mode) {
    throw new ApiError('Playback link is invalid.', 401, 'invalid_playback_token')
  }
  await enforceRateLimit(request, env, 'media-asset', claims.userId ?? undefined)
  const video = await loadVideo(env, videoId)
  if (video.status !== 'ready') throw new ApiError('This video is not ready to play.', 404, 'video_not_ready')
  const expectedRootKey = claims.mode === 'preview' ? video.preview_key : video.hls_key
  if (!expectedRootKey || claims.rootKey !== expectedRootKey) {
    throw new ApiError('Playback link is no longer valid. Reopen the video.', 401, 'invalid_playback_token')
  }
  // Only exclusive full media for a non-owner can depend on a purchase.
  // Continue to load the current video and recheck active purchases for every such asset.
  const entitled = video.visibility === 'exclusive' && claims.mode === 'full' &&
    claims.userId && claims.userId !== video.creator_id
    ? await userHasEntitlement(env, claims.userId, video.id)
    : false
  if (!canReadMediaAsset(
    video.visibility === 'exclusive' ? 'exclusive' : 'public',
    claims.mode,
    claims.userId,
    video.creator_id,
    entitled,
  )) throw new ApiError('Purchase required to continue watching.', 403, 'purchase_required')

  let relativePath: string
  try {
    relativePath = normalizeRelativePath(encodedPath.split('/').map(decodeURIComponent).join('/'))
  } catch {
    throw new ApiError('Invalid media path.', 400, 'invalid_media_path')
  }
  const rootDir = claims.rootKey.split('/').slice(0, -1).join('/')
  const key = normalizeRelativePath(`${rootDir}/${relativePath}`)
  if (!key.startsWith(`${rootDir}/`)) throw new ApiError('Invalid media path.', 400, 'invalid_media_path')
  const object = await mediaBucket(env).get(key)
  if (!object?.body) throw new ApiError('Media asset not found.', 404, 'media_not_found')

  const contentType = contentTypeForAsset(key)
  const headers = headersForCors(request, env)
  headers.set('Content-Type', contentType)
  headers.set('Cache-Control', 'private, no-store')
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
  if (contentType.includes('mpegurl')) {
    const text = await new Response(object.body).text()
    const rewritten = rewritePlaylist(text, request, claims, token, relativePath)
    return new Response(rewritten, { status: 200, headers })
  }
  return new Response(object.body, { status: 200, headers })
}

async function getPoster(request: Request, env: Env, videoId: string): Promise<Response> {
  await enforceRateLimit(request, env, 'poster')
  const video = await loadVideo(env, videoId)
  if (video.status !== 'ready' || !video.poster_key) throw new ApiError('Poster not found.', 404, 'not_found')
  const object = await mediaBucket(env).get(video.poster_key)
  if (!object?.body) throw new ApiError('Poster not found.', 404, 'not_found')
  const headers = headersForCors(request, env)
  headers.set('Content-Type', contentTypeForAsset(video.poster_key))
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Cache-Control', 'private, no-store')
  return new Response(object.body, { status: 200, headers })
}

// These limits also bound the cost and decoded size of creator-selected posters.
const maxPosterBytes = 512 * 1024
const maxPosterDimension = 1280

function validPosterJpeg(bytes: Uint8Array): boolean {
  if (bytes.length < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
      bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return false
  // Require a baseline/progressive JPEG frame header with sane dimensions before
  // the first scan. This is a structural/size check, not a full image decoder.
  let offset = 2
  let foundFrame = false
  while (offset + 3 < bytes.length) {
    if (bytes[offset++] !== 0xff) return false
    while (bytes[offset] === 0xff) offset++
    const marker = bytes[offset++]
    if (marker === 0xd9 || marker === 0x00 || marker === 0xd8) return false
    const length = (bytes[offset] << 8) | bytes[offset + 1]
    if (length < 2 || offset + length > bytes.length - 2) return false
    if (marker === 0xc0 || marker === 0xc2) {
      if (foundFrame || length < 11 || bytes[offset + 2] !== 8) return false
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4]
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6]
      const components = bytes[offset + 7]
      if (width < 1 || height < 1 || width > maxPosterDimension || height > maxPosterDimension ||
          ![1, 3].includes(components) || length !== 8 + 3 * components) return false
      foundFrame = true
    }
    if (marker === 0xda) return foundFrame && offset + length < bytes.length - 2
    offset += length
  }
  return false
}

async function updatePoster(request: Request, env: Env, videoId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'poster-edit', user.id)
  const video = await loadVideo(env, videoId)
  if (video.creator_id !== user.id) throw new ApiError('Video not found.', 404, 'not_found')
  if (video.status !== 'ready' || !video.poster_key) {
    throw new ApiError('This video is not ready for thumbnail editing.', 409, 'video_not_ready')
  }
  const type = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  if (type !== 'image/jpeg') throw new ApiError('Thumbnail must be a JPEG image.', 415, 'invalid_poster')
  const bytes = await readLimitedBody(request, maxPosterBytes)
  if (!validPosterJpeg(bytes)) throw new ApiError('Thumbnail is invalid or too large.', 400, 'invalid_poster')

  const prefix = `processed/${video.creator_id}/${video.id}/posters/`
  const version = crypto.randomUUID()
  const key = `${prefix}${version}.jpg`
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  const bucket = mediaBucket(env)
  await bucket.put(key, buffer, { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'private, max-age=300' } })
  // Compare-and-swap the existing pointer. A concurrent edit cannot overwrite
  // the winner's pointer or delete its thumbnail. Keep the original default.
  let updated: Record<string, unknown>[]
  try {
    updated = asRows(await dbRequest(env,
      `videos?id=eq.${encodeURIComponent(video.id)}&creator_id=eq.${encodeURIComponent(user.id)}&status=eq.ready&poster_key=eq.${encodeURIComponent(video.poster_key)}&select=id`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ poster_key: key }),
      }))
  } catch (error: unknown) {
    // The database might have committed despite a connection failure. Never
    // delete a potentially referenced object. Log for later orphan cleanup.
    console.warn('Poster pointer update uncertain', video.id, version)
    throw error
  }
  if (updated.length !== 1) {
    // Zero updated rows proves this key wasn't published by the conditional update.
    if (updated.length === 0) {
      try { await bucket.delete(key) } catch { console.warn('Could not remove unpublished poster', video.id, version) }
    }
    throw new ApiError('The thumbnail changed. Reopen the video and try again.', 409, 'poster_conflict')
  }
  // Only remove a prior generated custom poster, once the new pointer commits.
  const previous = video.poster_key.slice(prefix.length)
  if (video.poster_key.startsWith(prefix) && /^[0-9a-f-]{36}\.jpg$/i.test(previous) && uuid(previous.slice(0, -4))) {
    try { await bucket.delete(video.poster_key) } catch { console.warn('Could not remove previous custom poster', video.id) }
  }
  return jsonResponse(request, env, 200, { version })
}

// Creator-selected previews are deliberately short and use a small, independent
// copy of the existing 360p rendition. Never publish a pointer into full media.
const maxPreviewEditSeconds = 15
const maxPreviewEditBytes = 2 * 1024 * 1024
const previewSegmentName = (index: number) => `segment_${String(index).padStart(5, '0')}.ts`

function decodePreviewEdit(value: unknown, videoId: string, jobId: string, seconds: number) {
  const row = asRecord(value)
  const invalid = () => new ApiError('The processor returned an invalid preview.', 502, 'invalid_preview_output')
  if (row.videoId !== videoId || row.jobId !== jobId || !Array.isArray(row.segments) ||
      row.segments.length < 1 || row.segments.length > 5) throw invalid()
  let total = 0
  let duration = 0
  const segments = row.segments.map((value: unknown, index: number) => {
    const segment = asRecord(value)
    if (typeof segment.duration !== 'number' || !Number.isFinite(segment.duration) ||
        segment.duration < 0.001 || segment.duration > 5 ||
        typeof segment.data !== 'string' || segment.data.length > Math.ceil(maxPreviewEditBytes / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(segment.data)) throw invalid()
    let raw: string
    try { raw = atob(segment.data) } catch { throw invalid() }
    total += raw.length
    duration += segment.duration
    if (total > maxPreviewEditBytes || raw.length < 188 || raw.length % 188 !== 0) throw invalid()
    const buffer = new ArrayBuffer(raw.length)
    const bytes = new Uint8Array(buffer)
    for (let offset = 0; offset < raw.length; offset++) {
      bytes[offset] = raw.charCodeAt(offset)
      if (offset % 188 === 0 && bytes[offset] !== 0x47) throw invalid()
    }
    return { name: previewSegmentName(index), duration: segment.duration, buffer }
  })
  if (Math.abs(duration - seconds) > 0.25) throw invalid()
  // Construct the public-facing playlist here from known names and durations.
  // No processor-supplied URI, arbitrary R2 key or HLS directive is accepted.
  const playlist = ['#EXTM3U', '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:' + Math.ceil(Math.max(...segments.map(s => s.duration))),
    '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS',
    ...segments.flatMap(s => ['#EXTINF:' + s.duration.toFixed(6) + ',', s.name]), '#EXT-X-ENDLIST', ''].join('\n')
  return { segments, playlist }
}

async function removeCustomPreview(env: Env, prefix: string): Promise<void> {
  const bucket = mediaBucket(env)
  // Only versioned edit directories that this API exclusively creates reach
  // here. The original generated preview and all full-video objects are kept.
  const keys = ['index.m3u8', ...Array.from({ length: 5 }, (_, i) => previewSegmentName(i))]
  const outcomes = await Promise.allSettled(keys.map(name => bucket.delete(`${prefix}/${name}`)))
  if (outcomes.some(result => result.status === 'rejected')) console.warn('Custom preview cleanup incomplete', prefix)
}

async function updatePreview(request: Request, env: Env, videoId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'preview-edit', user.id)
  const video = await loadVideo(env, videoId)
  if (video.creator_id !== user.id) throw new ApiError('Video not found.', 404, 'not_found')
  const fullPrefix = `processed/${video.creator_id}/${video.id}/full`
  if (video.status !== 'ready' || video.hls_key !== fullPrefix + '/master.m3u8') {
    throw new ApiError('This video is not ready for preview editing.', 409, 'video_not_ready')
  }
  let data: Record<string, unknown>
  try { data = asRecord(JSON.parse(new TextDecoder().decode(await readLimitedBody(request, 1024)))) }
  catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('Invalid preview selection.')
  }
  const start = data.startSeconds
  const duration = data.durationSeconds
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 0 ||
      typeof duration !== 'number' || !Number.isSafeInteger(duration) ||
      duration < 1 || duration > maxPreviewEditSeconds ||
      start + duration > Math.min(video.duration_seconds, 1800) || data.confirmPublicPreview !== true) {
    throw new ApiError('Choose a public preview of 1–15 seconds within your video and confirm publishing.', 400, 'invalid_preview_range')
  }
  const bucket = mediaBucket(env)
  const processor = new URL(requiredEnv(env.FFMPEG_PROCESSOR_URL, 'FFMPEG_PROCESSOR_URL'))
  if (processor.pathname !== '/process' || processor.search || processor.hash || processor.username || processor.password) {
    throw new ApiError('Preview processing is not configured.', 503, 'processing_unavailable')
  }
  processor.pathname = '/preview-edit'
  const jobId = crypto.randomUUID()
  const body = JSON.stringify({ jobId, videoId: video.id, sourcePrefix: fullPrefix, startSeconds: start, durationSeconds: duration })
  const signature = await hmacHex(requiredEnv(env.PROCESSOR_SHARED_SECRET, 'PROCESSOR_SHARED_SECRET'), body)
  let generated: Response
  try {
    generated = await fetch(processor, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(85_000),
      headers: { 'Content-Type': 'application/json', 'X-Loop-Processor-Signature': signature }, body,
    })
  } catch {
    throw new ApiError('Preview processing is unavailable. Your current preview is unchanged.', 503, 'processor_unavailable')
  }
  if (generated.status === 503) throw new ApiError('The video processor is busy. Try again shortly.', 503, 'processor_busy')
  if (!generated.ok) throw new ApiError('Could not generate this preview. Try another selection.', 502, 'preview_processing_failed')
  let decoded: ReturnType<typeof decodePreviewEdit>
  try {
    const payload = JSON.parse(new TextDecoder().decode(await readLimitedBody(generated, 3 * 1024 * 1024)))
    decoded = decodePreviewEdit(payload, video.id, jobId, duration)
  } catch {
    throw new ApiError('The processor returned an invalid preview. Your current preview is unchanged.', 502, 'invalid_preview_output')
  }
  const base = `processed/${video.creator_id}/${video.id}/preview-edits/`
  const prefix = base + jobId
  const key = prefix + '/index.m3u8'
  try {
    for (const segment of decoded.segments) {
      await bucket.put(prefix + '/' + segment.name, segment.buffer, { httpMetadata: { contentType: 'video/mp2t', cacheControl: 'private, no-store' } })
    }
    const playlist = new TextEncoder().encode(decoded.playlist)
    const playlistBuffer = new ArrayBuffer(playlist.byteLength)
    new Uint8Array(playlistBuffer).set(playlist)
    await bucket.put(key, playlistBuffer, { httpMetadata: { contentType: 'application/vnd.apple.mpegurl', cacheControl: 'private, no-store' } })
  } catch (error) {
    await removeCustomPreview(env, prefix)
    throw error
  }
  // Compare-and-swap the current pointer; never overwrite a concurrent edit,
  // a new encoding, or a video whose visibility/ownership/status has changed.
  let updated: Record<string, unknown>[]
  try {
    const current = video.preview_key === null ? 'is.null' : 'eq.' + encodeURIComponent(video.preview_key)
    updated = asRows(await dbRequest(env,
      `videos?id=eq.${encodeURIComponent(video.id)}&creator_id=eq.${encodeURIComponent(user.id)}&status=eq.ready&visibility=eq.${encodeURIComponent(video.visibility)}&hls_key=eq.${encodeURIComponent(video.hls_key)}&preview_key=${current}&select=id`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ preview_key: key, preview_seconds: duration }),
      }))
  } catch (error) {
    // The commit may have succeeded. Never delete a potentially live preview.
    console.warn('Preview pointer update uncertain', video.id, jobId)
    throw error
  }
  if (updated.length !== 1) {
    if (updated.length === 0) await removeCustomPreview(env, prefix)
    throw new ApiError('The video changed. Reopen it and try again.', 409, 'preview_conflict')
  }
  const previous = video.preview_key?.startsWith(base) ? video.preview_key.slice(base.length).split('/') : []
  if (previous.length === 2 && uuid(previous[0]) && previous[1] === 'index.m3u8' && previous[0] !== jobId) {
    await removeCustomPreview(env, base + previous[0])
  }
  return jsonResponse(request, env, 200, { version: jobId, previewSeconds: duration })
}

function extensionForImage(type: string): string {
  if (type === 'image/jpeg') return 'jpg'
  if (type === 'image/png') return 'png'
  if (type === 'image/webp') return 'webp'
  throw new ApiError('Stories support JPEG, PNG, or WebP images.')
}

function verifyImageBytes(bytes: Uint8Array, contentType: string): boolean {
  if (contentType === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (contentType === 'image/png') {
    return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
  }
  return contentType === 'image/webp' &&
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
}

async function createStory(request: Request, env: Env): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'story-create', user.id)
  if (request.headers.get('X-Loop-Content-Declaration') !== 'v1') throw new ApiError('Confirm the content declaration before sharing.', 400, 'content_declaration_required')
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].toLowerCase() ?? ''
  const extension = extensionForImage(contentType)
  const bytes = await readLimitedBody(request, 10 * 1024 * 1024)
  if (bytes.length === 0) {
    throw new ApiError('Story images must be no larger than 10 MB.')
  }
  if (!verifyImageBytes(bytes, contentType)) throw new ApiError('The uploaded image file is invalid.')

  const storyId = crypto.randomUUID()
  const mediaKey = `stories/${user.id}/${storyId}.${extension}`
  const imageBuffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(imageBuffer).set(bytes)
  await mediaBucket(env).put(mediaKey, imageBuffer, {
    httpMetadata: { contentType, cacheControl: 'private, no-store' },
  })
  try {
    await dbRequest(env, 'stories', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        id: storyId,
        creator_id: user.id,
        media_key: mediaKey,
        media_type: 'image',
        content_declaration_version: 'v1',
        content_declared_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      }),
    })
  } catch (error) {
    await mediaBucket(env).delete(mediaKey)
    throw error
  }
  return jsonResponse(request, env, 201, { id: storyId, expiresInSeconds: 86400 })
}

async function getStoryMedia(request: Request, env: Env, storyId: string): Promise<Response> {
  await enforceRateLimit(request, env, 'story-media')
  if (!uuid(storyId)) throw new ApiError('Story not found.', 404, 'not_found')
  const rows = asRows(await dbRequest(
    env,
    `stories?select=id,media_key,media_type,expires_at&moderation_state=eq.visible&id=eq.${encodeURIComponent(storyId)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`,
  ))
  const story = rows[0]
  if (!story || typeof story.media_key !== 'string') throw new ApiError('Story not found or expired.', 404, 'not_found')
  const object = await mediaBucket(env).get(story.media_key)
  if (!object?.body) throw new ApiError('Story media not found.', 404, 'not_found')
  const headers = headersForCors(request, env)
  headers.set('Content-Type', contentTypeForAsset(story.media_key))
  headers.set('Cache-Control', 'private, no-store')
  return new Response(object.body, { status: 200, headers })
}

async function deleteStory(request: Request, env: Env, storyId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'story-delete', user.id)
  if (!uuid(storyId)) throw new ApiError('Story not found.', 404, 'not_found')
  const rows = asRows(await dbRequest(
    env,
    `stories?select=id,media_key,creator_id&id=eq.${encodeURIComponent(storyId)}&creator_id=eq.${encodeURIComponent(user.id)}&limit=1`,
  ))
  const story = rows[0]
  if (!story) throw new ApiError('Story not found.', 404, 'not_found')
  await requireUnreportedPost(env, 'story', storyId)
  const key = typeof story.media_key === 'string' ? story.media_key : null
  await dbRequest(env, `stories?id=eq.${encodeURIComponent(storyId)}&creator_id=eq.${encodeURIComponent(user.id)}`, {
    method: 'DELETE',
  })
  if (key) await mediaBucket(env).delete(key)
  return jsonResponse(request, env, 200, { deleted: true })
}

type UploadRow = {
  id: string
  video_id: string
  user_id: string
  source_key: string
  multipart_upload_id: string
  total_bytes: number
  status: string
  expires_at: string
}

function uploadFrom(value: unknown): UploadRow {
  const row = asRecord(value)
  if (
    typeof row.id !== 'string' ||
    typeof row.video_id !== 'string' ||
    typeof row.user_id !== 'string' ||
    typeof row.source_key !== 'string' ||
    typeof row.multipart_upload_id !== 'string' ||
    typeof row.total_bytes !== 'number' ||
    typeof row.status !== 'string' ||
    typeof row.expires_at !== 'string'
  ) {
    throw new ApiError('Upload metadata is invalid.', 502, 'invalid_upload_metadata')
  }
  return row as UploadRow
}

async function loadUpload(env: Env, uploadId: string, userId?: string): Promise<UploadRow> {
  if (!uuid(uploadId)) throw new ApiError('Upload not found.', 404, 'not_found')
  const ownerFilter = userId ? `&user_id=eq.${encodeURIComponent(userId)}` : ''
  const rows = asRows(await dbRequest(
    env,
    `video_uploads?select=id,video_id,user_id,source_key,multipart_upload_id,total_bytes,status,expires_at&id=eq.${encodeURIComponent(uploadId)}${ownerFilter}&limit=1`,
  ))
  if (!rows[0]) throw new ApiError('Upload not found.', 404, 'not_found')
  return uploadFrom(rows[0])
}

async function expireIncompleteUpload(env: Env, upload: UploadRow): Promise<void> {
  const expiresAt = Date.parse(upload.expires_at)
  if (!Number.isFinite(expiresAt)) throw new ApiError('Upload expiration metadata is invalid.', 502, 'invalid_upload_metadata')
  if (upload.status !== 'uploading' || expiresAt > Date.now()) return

  const completedObject = await mediaBucket(env).head(upload.source_key)
  if (completedObject) {
    if (completedObject.size !== upload.total_bytes) {
      throw new ApiError('The completed upload size does not match its reservation.', 409, 'upload_size_mismatch')
    }
    return
  }

  await mediaBucket(env).resumeMultipartUpload(upload.source_key, upload.multipart_upload_id).abort()
  await dbRequest(env, `videos?id=eq.${encodeURIComponent(upload.video_id)}&creator_id=eq.${encodeURIComponent(upload.user_id)}`, {
    method: 'DELETE',
  })
  throw new ApiError('This upload expired after 24 hours. Start a new upload.', 410, 'upload_expired')
}

function requireUploadPipeline(env: Env) {
  mediaBucket(env)
  if (!env.VIDEO_JOBS) throw new ApiError('Video processing queue is not configured.', 503, 'processing_unavailable')
  requiredEnv(env.FFMPEG_PROCESSOR_URL, 'FFMPEG_PROCESSOR_URL')
  requiredEnv(env.PROCESSOR_SHARED_SECRET, 'PROCESSOR_SHARED_SECRET')
}

async function enforceUploadQuota(env: Env, userId: string, requestedBytes: number): Promise<void> {
  const rows = asRows(await dbRequest(
    env,
    `video_uploads?select=total_bytes&user_id=eq.${encodeURIComponent(userId)}&status=in.(uploading,uploaded,processing)&created_at=gte.${encodeURIComponent(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())}&limit=4`,
  ))
  if (rows.length >= 3) {
    throw new ApiError('You can have up to three active video uploads at a time.', 429, 'upload_quota_exceeded')
  }
  const activeBytes = rows.reduce((total, row) => {
    if (typeof row.total_bytes !== 'number' || !Number.isSafeInteger(row.total_bytes) || row.total_bytes < 0) {
      throw new ApiError('Active upload metadata is invalid.', 502, 'invalid_upload_metadata')
    }
    return total + row.total_bytes
  }, 0)
  if (activeBytes + requestedBytes > 5 * 1024 * 1024 * 1024) {
    throw new ApiError('Active uploads cannot reserve more than 5 GB at a time.', 429, 'upload_quota_exceeded')
  }
}

const maxVideoBytes = 500 * 1024 * 1024
const uploadPartBytes = 16 * 1024 * 1024

async function createVideoUpload(request: Request, env: Env): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'upload-create', user.id)
  requireUploadPipeline(env)
  const data = await requestJson(request)
  if (data.contentDeclaration !== 'v1') throw new ApiError('Confirm the content declaration before uploading.', 400, 'content_declaration_required')
  const title = requiredString(data.title, 'Title', 120)
  const description = typeof data.description === 'string' ? data.description.trim().slice(0, 2000) : ''
  const format = data.format
  const durationSeconds = data.durationSeconds
  const visibility = data.visibility === undefined ? 'public' : data.visibility
  const priceMinor = data.priceMinor === undefined ? null : data.priceMinor
  const previewSeconds = data.previewSeconds === undefined
    ? Math.min(15, typeof durationSeconds === 'number' ? durationSeconds : 15) : data.previewSeconds
  const category = typeof data.category === 'string' ? data.category.trim() : 'General'
  const totalBytes = data.totalBytes
  const contentType = data.contentType

  if (format !== 'short' && format !== 'long') throw new ApiError('Choose a supported video format.')
  if (typeof durationSeconds !== 'number' || !Number.isInteger(durationSeconds)) {
    throw new ApiError('Video duration is required.')
  }
  if (
    (format === 'short' && (durationSeconds < 1 || durationSeconds > 120)) ||
    (format === 'long' && (durationSeconds < 1 || durationSeconds > 1800))
  ) {
    throw new ApiError('Short videos must be 1–120 seconds and full-length videos 1 second–30 minutes.')
  }
  if (visibility !== 'public' && visibility !== 'exclusive') throw new ApiError('Choose public or exclusive visibility.')
  if (visibility === 'exclusive' && !paymentsEnabled(env.PAYMENTS_ENABLED)) {
    throw new ApiError('Exclusive uploads are disabled until payment security checks are complete.', 503, 'payments_disabled')
  }
  if (
    (visibility === 'exclusive' && (typeof priceMinor !== 'number' || !Number.isInteger(priceMinor) || priceMinor < 100 || priceMinor > 100000000)) ||
    (visibility === 'public' && priceMinor !== null)
  ) {
    throw new ApiError('Exclusive videos need a price between ₹1 and ₹1,000,000.')
  }
  if (typeof previewSeconds !== 'number' || !Number.isInteger(previewSeconds) || previewSeconds < 1 || previewSeconds > Math.min(durationSeconds, 120)) {
    throw new ApiError('Preview length must be between 1 second and 2 minutes.')
  }
  if (category.length < 1 || category.length > 48) throw new ApiError('Category must be between 1 and 48 characters.')
  if (typeof totalBytes !== 'number' || !Number.isInteger(totalBytes) || totalBytes < 1 || totalBytes > maxVideoBytes) {
    throw new ApiError('Video must be no larger than 500 MB (500 MiB).')
  }
  const acceptedTypes = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'])
  if (typeof contentType !== 'string' || !acceptedTypes.has(contentType.toLowerCase())) {
    throw new ApiError('Upload an MP4, WebM, MOV, or MKV video.')
  }
  await enforceUploadQuota(env, user.id, totalBytes)

  const videoId = crypto.randomUUID()
  const uploadId = crypto.randomUUID()
  const sourceKey = `uploads/${user.id}/${videoId}/source`
  const multipart = await mediaBucket(env).createMultipartUpload(sourceKey, {
    httpMetadata: { contentType: contentType.toLowerCase() },
  })

  try {
    await dbRequest(env, 'rpc/create_video_upload_declared', {
      method: 'POST',
      body: JSON.stringify({
        p_video_id: videoId,
        p_upload_id: uploadId,
        p_creator_id: user.id,
        p_title: title,
        p_description: description,
        p_format: format,
        p_duration_seconds: durationSeconds,
        p_visibility: visibility,
        p_price_minor: priceMinor,
        p_preview_seconds: previewSeconds,
        p_category: category,
        p_source_key: sourceKey,
        p_multipart_upload_id: multipart.uploadId,
        p_total_bytes: totalBytes,
        p_content_type: contentType.toLowerCase(),
        p_declaration_version: 'v1',
      }),
    })
  } catch (error) {
    await multipart.abort()
    throw error
  }
  return jsonResponse(request, env, 201, { videoId, uploadId, partSizeBytes: uploadPartBytes })
}

async function getUpload(request: Request, env: Env, uploadId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'upload-status', user.id)
  const upload = await loadUpload(env, uploadId, user.id)
  await expireIncompleteUpload(env, upload)
  let status = upload.status
  if (upload.status === 'uploading') {
    const completedObject = await mediaBucket(env).head(upload.source_key)
    if (completedObject) {
      if (completedObject.size !== upload.total_bytes) {
        throw new ApiError('The completed upload size does not match its reservation.', 409, 'upload_size_mismatch')
      }
      status = 'uploaded'
    }
  }
  // The Workers R2MultipartUpload API cannot enumerate uploaded parts.
  // Returning an empty list makes the client safely resend parts when resuming;
  // R2 replaces a repeated part number and validates ETags at completion.
  return jsonResponse(request, env, 200, {
    uploadId: upload.id,
    videoId: upload.video_id,
    status,
    parts: [],
  })
}

async function putUploadPart(
  request: Request,
  env: Env,
  uploadId: string,
  partNumber: number,
): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'upload-part', user.id)
  const upload = await loadUpload(env, uploadId, user.id)
  await expireIncompleteUpload(env, upload)
  if (upload.status !== 'uploading') throw new ApiError('This upload is no longer accepting parts.', 409, 'upload_closed')
  if (upload.total_bytes > maxVideoBytes) throw new ApiError('Upload exceeds the 500 MB limit.', 413, 'payload_too_large')
  const expectedParts = Math.ceil(upload.total_bytes / uploadPartBytes)
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > expectedParts) throw new ApiError('Invalid part number.')
  const expectedBytes = Math.min(uploadPartBytes, upload.total_bytes - (partNumber - 1) * uploadPartBytes)
  const contentLength = request.headers.get('Content-Length')
  if (contentLength !== null && Number(contentLength) !== expectedBytes) throw new ApiError('Upload part does not match its reserved size.', 400, 'parts_mismatch')
  const bytes = await readLimitedBody(request, expectedBytes)
  if (bytes.byteLength !== expectedBytes) throw new ApiError('Upload part does not match its reserved size.', 400, 'parts_mismatch')
  const multipart = mediaBucket(env).resumeMultipartUpload(upload.source_key, upload.multipart_upload_id)
  // Pass a known-length ArrayBuffer to R2. A newly wrapped ReadableStream has
  // no declared length and is rejected by the Workers R2 multipart API.
  const body = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(body).set(bytes)
  const part = await multipart.uploadPart(partNumber, body)
  return jsonResponse(request, env, 200, { partNumber: part.partNumber, etag: part.etag, size: part.size })
}

function parseParts(value: unknown): UploadedPart[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10000) throw new ApiError('Upload parts are invalid.')
  const parts = value.map((partValue) => {
    const part = asRecord(partValue)
    if (
      typeof part.partNumber !== 'number' || !Number.isInteger(part.partNumber) ||
      typeof part.etag !== 'string' || part.etag.length < 1 || part.etag.length > 256
    ) {
      throw new ApiError('Upload parts are invalid.')
    }
    return { partNumber: part.partNumber, etag: part.etag }
  })
  parts.sort((left, right) => left.partNumber - right.partNumber)
  if (parts.some((part, index) => part.partNumber !== index + 1)) {
    throw new ApiError('Upload parts must be consecutive and start at one.')
  }
  return parts
}

async function completeVideoUpload(request: Request, env: Env, uploadId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'upload-complete', user.id)
  requireUploadPipeline(env)
  const upload = await loadUpload(env, uploadId, user.id)
  await expireIncompleteUpload(env, upload)
  const data = await requestJson(request)
  if (upload.total_bytes > maxVideoBytes) throw new ApiError('Upload exceeds the 500 MB limit.', 413, 'payload_too_large')

  if (upload.status === 'uploading') {
    const bucket = mediaBucket(env)
    const completedObject = await bucket.head(upload.source_key)
    if (completedObject) {
      if (completedObject.size !== upload.total_bytes) {
        throw new ApiError('The completed upload size does not match its reservation.', 409, 'upload_size_mismatch')
      }
    } else {
      const suppliedParts = parseParts(data.parts)
      const expectedPartCount = Math.ceil(upload.total_bytes / uploadPartBytes)
      if (suppliedParts.length !== expectedPartCount) {
        throw new ApiError('Some upload parts are missing. Resume the upload and try again.', 409, 'parts_mismatch')
      }
      // R2's complete() validates the supplied part numbers and ETags. The
      // final object-size check below verifies the reserved byte total.
      const multipart = bucket.resumeMultipartUpload(upload.source_key, upload.multipart_upload_id)
      await multipart.complete(suppliedParts)
    }
  } else if (!['uploaded', 'processing'].includes(upload.status)) {
    throw new ApiError('This upload cannot be completed.', 409, 'upload_closed')
  }

  const storedSource = await mediaBucket(env).head(upload.source_key)
  if (!storedSource || storedSource.size !== upload.total_bytes) {
    throw new ApiError('The stored upload is incomplete or has an unexpected size.', 409, 'upload_size_mismatch')
  }

  const jobResult = await dbRequest(env, 'rpc/complete_video_upload', {
    method: 'POST',
    body: JSON.stringify({ p_upload_id: upload.id }),
  })
  const jobId = typeof jobResult === 'string' ? jobResult : Array.isArray(jobResult) ? jobResult[0] : null
  if (typeof jobId !== 'string' || !uuid(jobId)) {
    throw new ApiError('The upload was stored, but processing could not be queued.', 502, 'processing_queue_failed')
  }
  await env.VIDEO_JOBS?.send({ jobId, videoId: upload.video_id, uploadId: upload.id })
  return jsonResponse(request, env, 202, { videoId: upload.video_id, status: 'processing' })
}

async function requireUnreportedPost(env: Env, kind: 'video' | 'story', id: string): Promise<void> {
  const rows = asRows(await dbRequest(env, `moderation_cases?select=id&target_kind=eq.${kind}&target_id=eq.${encodeURIComponent(id)}&status=eq.open&limit=1`))
  if (rows.length) throw new ApiError('This post has an open report. Contact support to request removal.', 409, 'post_protected')
}

async function reserveVideoRemoval(env: Env, videoId: string, creatorId: string, uploadId: string | null = null): Promise<void> {
  await requireUnreportedPost(env, 'video', videoId)
  const result = await dbRequest(env, 'rpc/reserve_video_removal', {
    method: 'POST', body: JSON.stringify({ p_video_id: videoId, p_creator_id: creatorId, p_upload_id: uploadId }),
  })
  if (result === 'accepted') return
  if (result === 'not_found') throw new ApiError('Video not found.', 404, 'not_found')
  if (result === 'active') throw new ApiError('An active or uncertain processing job cannot be deleted. Try again after processing finishes.', 409, 'video_processing')
  if (result === 'protected') throw new ApiError('This video has a purchase or report record. Contact support to request removal.', 409, 'video_protected')
  if (result === 'manual_review') throw new ApiError('Contact support to remove this video.', 409, 'removal_review')
  throw new ApiError('Could not reserve video removal.', 502, 'removal_failed')
}

async function deleteVideoUpload(request: Request, env: Env, uploadId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'upload-delete', user.id)
  const upload = await loadUpload(env, uploadId, user.id)
  await reserveVideoRemoval(env, upload.video_id, user.id, uploadId)
  return jsonResponse(request, env, 200, { deleted: true, cleanupPending: true })
}

async function deleteCreatorVideo(request: Request, env: Env, videoId: string): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'video-delete', user.id)
  if (!uuid(videoId)) throw new ApiError('Video not found.', 404, 'not_found')
  await reserveVideoRemoval(env, videoId, user.id)
  return jsonResponse(request, env, 202, { deleted: true, cleanupPending: true })
}

// Drain only the exact creator/video prefixes recorded by the atomic removal.
// A bounded page per prefix per pass prevents long-running cleanup requests.
async function drainRemovalPrefix(bucket: ReturnType<typeof mediaBucket>, prefix: string): Promise<boolean> {
  const page = await bucket.list({ prefix, limit: 500 })
  if (page.objects.some(object => !object.key.startsWith(prefix))) throw new Error('Unexpected cleanup key')
  if (page.objects.length) await bucket.delete(page.objects.map(object => object.key))
  return page.objects.length === 0 && !page.truncated
}

async function recoverVideoRemovals(env: Env): Promise<void> {
  const now = new Date().toISOString()
  const rows = asRows(await dbRequest(env,
    `video_removal_cleanup?select=video_id,creator_id,multipart_upload_id,next_attempt_at,first_pass_at&completed_at=is.null&next_attempt_at=lte.${encodeURIComponent(now)}&order=next_attempt_at.asc&limit=3`))
  for (const row of rows) {
    if (typeof row.video_id !== 'string' || typeof row.creator_id !== 'string' || !uuid(row.video_id) || !uuid(row.creator_id) || typeof row.next_attempt_at !== 'string') continue
    const path = `video_removal_cleanup?video_id=eq.${encodeURIComponent(row.video_id)}&completed_at=is.null`
    // Claim the sweep. A crash leaves a due row for the next scheduled run.
    const claimUntil = new Date(Date.now() + 10 * 60 * 1000).toISOString()
    const reserved = asRows(await dbRequest(env,
      `${path}&next_attempt_at=eq.${encodeURIComponent(row.next_attempt_at)}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ next_attempt_at: claimUntil }),
      }))
    if (reserved.length !== 1) continue
    const claimPath = `${path}&next_attempt_at=eq.${encodeURIComponent(claimUntil)}`
    try {
      const bucket = mediaBucket(env)
      const sourcePrefix = `uploads/${row.creator_id}/${row.video_id}/`
      if (typeof row.multipart_upload_id === 'string' && row.multipart_upload_id) {
        try { await bucket.resumeMultipartUpload(sourcePrefix + 'source', row.multipart_upload_id).abort() }
        catch (error) {
          // Cloudflare documents 10024 as NoSuchUpload: already aborted or no longer exists.
          if (!(error instanceof Error && error.message.endsWith('(10024)'))) throw error
        }
      }
      const sourceEmpty = await drainRemovalPrefix(bucket, sourcePrefix)
      const processedEmpty = await drainRemovalPrefix(bucket, `processed/${row.creator_id}/${row.video_id}/`)
      if (!sourceEmpty || !processedEmpty) continue
      // Repeat a day later to catch a storage write that began before the DB removal.
      const patch = typeof row.first_pass_at === 'string'
        ? { completed_at: new Date().toISOString(), multipart_upload_id: null }
        : { first_pass_at: new Date().toISOString(), next_attempt_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() }
      await dbRequest(env, claimPath, { method: 'PATCH', body: JSON.stringify(patch) })
    } catch {
      console.warn('Video removal cleanup pending', { videoId: row.video_id })
    }
  }
}

const maxDispatchAttempts = 10

function retryDelay(attempt: number): number {
  return Math.min(30 * 2 ** Math.min(5, Math.max(0, attempt - 1)), 600)
}

async function finishJob(env: Env, job: Record<string, unknown>, attempt: number, status: 'ready' | 'failed',
  output?: { hlsKey: string; posterKey: string; previewKey: string | null; durationSeconds: number; previewSeconds: number },
  errorCode?: string): Promise<string> {
  const result = await dbRequest(env, 'rpc/finalize_video_processing_job', {
    method: 'POST', body: JSON.stringify({
      p_job_id: job.id, p_video_id: job.video_id, p_upload_id: job.upload_id,
      p_attempt: attempt, p_status: status, p_hls_key: output?.hlsKey ?? null,
      p_poster_key: output?.posterKey ?? null, p_preview_key: output?.previewKey ?? null,
      p_duration_seconds: output?.durationSeconds ?? null, p_preview_seconds: output?.previewSeconds ?? null,
      p_error_code: errorCode ?? null,
    }),
  })
  if (typeof result !== 'string' || !['ready', 'failed', 'stale', 'already_ready', 'already_failed'].includes(result)) throw new ApiError('Invalid processing completion result.', 502, 'invalid_job_result')
  return result
}

// Cloudflare Workers may reject redirect: 'error' without a compatibility flag.
// Manual redirects retain the no-forwarding security boundary; non-2xx is rejected.
async function processorHealth(processorUrl: string): Promise<'idle' | 'busy' | 'unavailable'> {
  try {
    const response = await fetch(new URL('/health', processorUrl).href, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(80_000) })
    if (!response.ok) return 'unavailable'
    const state = asRecord(await response.json())
    if (state.status !== 'ok' || typeof state.activeJobs !== 'number' || !Number.isSafeInteger(state.activeJobs) || state.activeJobs < 0) return 'unavailable'
    return state.activeJobs === 0 ? 'idle' : 'busy'
  } catch { return 'unavailable' }
}

async function dispatchVideoJob(message: QueueMessage, env: Env): Promise<void> {
  const data = asRecord(message.body)
  const jobId = requiredString(data.jobId, 'Job ID', 36)
  const videoId = requiredString(data.videoId, 'Video ID', 36)
  const uploadId = requiredString(data.uploadId, 'Upload ID', 36)
  if (![jobId, videoId, uploadId].every(uuid)) throw new ApiError('Video job metadata is invalid.', 400, 'invalid_job')
  const rows = asRows(await dbRequest(env,
    `video_processing_jobs?select=id,video_id,upload_id,status,attempts&id=eq.${encodeURIComponent(jobId)}&video_id=eq.${encodeURIComponent(videoId)}&upload_id=eq.${encodeURIComponent(uploadId)}&limit=1`))
  const job = rows[0]
  if (!job || job.status !== 'queued') return
  if (typeof job.attempts !== 'number' || !Number.isSafeInteger(job.attempts) || job.attempts < 0) throw new ApiError('Invalid processing attempt.', 502)
  if (job.attempts >= maxDispatchAttempts) {
    await finishJob(env, job, job.attempts, 'failed', undefined, 'delivery_exhausted')
    return
  }
  const upload = await loadUpload(env, uploadId)
  const video = await loadVideo(env, videoId)
  if (video.status !== 'processing' || upload.status !== 'processing') return
  if (upload.total_bytes > maxVideoBytes) {
    await finishJob(env, job, job.attempts, 'failed', undefined, 'source_too_large')
    return
  }
  const source = await mediaBucket(env).head(upload.source_key)
  if (!source || source.size !== upload.total_bytes) {
    await finishJob(env, job, job.attempts, 'failed', undefined, 'source_missing_or_incomplete')
    return
  }
  const processorUrl = requiredEnv(env.FFMPEG_PROCESSOR_URL, 'FFMPEG_PROCESSOR_URL')
  const secret = requiredEnv(env.PROCESSOR_SHARED_SECRET, 'PROCESSOR_SHARED_SECRET')
  const apiOrigin = requiredEnv(env.API_ORIGIN, 'API_ORIGIN').replace(/\/+$/, '')
  // A busy processor is not a failed dispatch. Let the queue back off
  // without consuming the persisted attempt budget.
  const health = await processorHealth(processorUrl)
  if (health === 'busy') {
    // Tell the recovery sweep that a live queue delivery is still tracking
    // this job. This is not a processing start and does not spend an attempt.
    await dbRequest(env, `video_processing_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.queued&attempts=eq.${job.attempts}`, {
      method: 'PATCH', body: JSON.stringify({ queue_heartbeat_at: new Date().toISOString() }),
    })
    throw new ApiError('Processor is busy.', 503, 'processor_busy')
  }
  const attempt = job.attempts + 1
  // CAS on the previous attempt makes a duplicated queue delivery harmless.
  const claimed = asRows(await dbRequest(env,
    `video_processing_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.queued&attempts=eq.${job.attempts}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'processing', attempts: attempt, started_at: new Date().toISOString() }),
    }))
  if (claimed.length !== 1) return

  const payload = JSON.stringify({
    jobId, attempt, videoId, uploadId, sourceKey: upload.source_key,
    outputPrefix: `processed/${video.creator_id}/${video.id}`,
    callbackUrl: `${apiOrigin}/v1/internal/jobs/${jobId}/complete`,
    metadata: { format: video.format, durationSeconds: video.duration_seconds, visibility: video.visibility, previewSeconds: video.preview_seconds },
  })
  let deliveryUncertain = false
  try {
    // Wake on demand, never continuously ping an idle free service.
    if (health !== 'idle') throw new ApiError('Processor is waking or busy.', 503, 'processor_unavailable')
    const signature = await hmacHex(secret, payload)
    deliveryUncertain = true
    const response = await fetch(processorUrl, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(25_000),
      headers: { 'Content-Type': 'application/json', 'X-Loop-Processor-Signature': signature }, body: payload,
    })
    if (response.status === 202) return
    // Explicit processor rejection is safe to retry; a gateway/network error
    // may mean the job already started. Keep its attempt valid until recovery.
    if (response.status === 503) {
      try { deliveryUncertain = asRecord(await response.json()).error !== 'Processor is busy.' } catch { /* uncertain */ }
    } else if ((response.status >= 300 && response.status < 400) || [400, 401, 413].includes(response.status)) {
      deliveryUncertain = false
    }
    throw new ApiError('Processor did not accept the job.', 502, 'processor_unavailable')
  } catch (error: unknown) {
    if (deliveryUncertain) {
      console.warn('Processor delivery outcome uncertain; retained active claim', jobId, attempt)
      return
    }
    // A response can be lost after acceptance. Only reset our exact claim;
    // any completed callback wins and a stale callback never corrupts a newer attempt.
    const released = asRows(await dbRequest(env,
      `video_processing_jobs?id=eq.${encodeURIComponent(jobId)}&status=eq.processing&attempts=eq.${attempt}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'queued' }),
      }))
    if (released.length === 0) return
    if (attempt >= maxDispatchAttempts) {
      await finishJob(env, job, attempt, 'failed', undefined, 'delivery_exhausted')
      return
    }
    throw error
  }
}

async function completeProcessorJob(request: Request, env: Env, jobId: string): Promise<Response> {
  const secret = requiredEnv(env.PROCESSOR_SHARED_SECRET, 'PROCESSOR_SHARED_SECRET')
  const body = await request.text()
  const received = request.headers.get('X-Loop-Processor-Signature') ?? ''
  const expected = await hmacHex(secret, body)
  if (!constantTimeEqual(received.toLowerCase(), expected)) throw new ApiError('Processor signature is invalid.', 401, 'invalid_processor_signature')
  if (!uuid(jobId)) throw new ApiError('Processing job not found.', 404, 'not_found')
  let decoded: unknown
  try { decoded = JSON.parse(body) } catch { throw new ApiError('Processor response is invalid.') }
  const payload = asRecord(decoded)
  const rows = asRows(await dbRequest(env,
    `video_processing_jobs?select=id,video_id,upload_id,status,attempts,error_code&id=eq.${encodeURIComponent(jobId)}&limit=1`))
  const job = rows[0]
  if (!job || typeof job.video_id !== 'string' || typeof job.upload_id !== 'string' || typeof job.attempts !== 'number') throw new ApiError('Processing job not found.', 404, 'not_found')
  if (payload.videoId !== job.video_id || payload.jobId !== jobId) throw new ApiError('Processor job identity does not match.', 400, 'job_identity_mismatch')
  if (job.status === 'ready' || (job.status === 'failed' && job.error_code !== 'delivery_exhausted')) {
    return jsonResponse(request, env, 200, { accepted: true, ignored: true })
  }
  // New processing callbacks must identify their exact dispatch. Drain the
  // old processor before switching the Worker; a legacy completion can be
  // recovered using its retained source, never published under a newer claim.
  const attempt = payload.attempt
  if (typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 0) throw new ApiError('Invalid processor attempt.')
  if (attempt !== job.attempts) {
    return jsonResponse(request, env, 200, { accepted: true, ignored: true })
  }
  if (payload.status === 'failed') {
    const code = typeof payload.errorCode === 'string' && /^[a-z0-9_-]{1,64}$/i.test(payload.errorCode) ? payload.errorCode : 'processing_failed'
    await finishJob(env, job, attempt, 'failed', undefined, code)
    return jsonResponse(request, env, 200, { accepted: true })
  }
  if (payload.status !== 'ready') throw new ApiError('Processor status is invalid.')
  const video = await loadVideo(env, job.video_id)
  const upload = await loadUpload(env, job.upload_id)
  const prefix = `processed/${video.creator_id}/${video.id}`
  const hlsKey = requiredString(payload.hlsKey, 'HLS key', 512)
  const posterKey = requiredString(payload.posterKey, 'Poster key', 512)
  const previewKey = payload.previewKey === null ? null : requiredString(payload.previewKey, 'Preview key', 512)
  const durationSeconds = payload.durationSeconds
  if (hlsKey !== prefix + '/full/master.m3u8' || posterKey !== prefix + '/poster.jpg' ||
      previewKey !== prefix + '/preview/index.m3u8') throw new ApiError('Processor output paths are invalid.', 400, 'invalid_processor_output')
  if (typeof durationSeconds !== 'number' || !Number.isSafeInteger(durationSeconds) || durationSeconds < 1 ||
      durationSeconds > (video.format === 'short' ? 120 : 1800)) throw new ApiError('Processed video duration is outside the allowed range.', 400, 'invalid_duration')
  const bucket = mediaBucket(env)
  const objects = await Promise.all([bucket.head(hlsKey), bucket.head(posterKey), bucket.head(previewKey)])
  if (objects.some(object => !object || object.size < 1)) throw new ApiError('Processor output is incomplete.', 400, 'incomplete_processor_output')
  const result = await finishJob(env, job, attempt, 'ready', {
    hlsKey, posterKey, previewKey, durationSeconds, previewSeconds: Math.min(video.preview_seconds, durationSeconds),
  })
  if (result === 'ready') {
    // Only delete the source after the atomic database publication committed.
    try { await bucket.delete(upload.source_key) } catch { console.warn('Published source cleanup pending', jobId) }
  }
  return jsonResponse(request, env, 200, { accepted: true })
}

// Recovery runs only when actual stale queued work exists: no keepalive pings,
// no unconditional Render requests, no rewriting ready or failed videos.
async function recoverQueuedJobs(env: Env): Promise<void> {
  if (!env.VIDEO_JOBS) return
  const cutoff = encodeURIComponent(new Date(Date.now() - 15 * 60 * 1000).toISOString())
  const rows = asRows(await dbRequest(env,
    `video_processing_jobs?select=id,video_id,upload_id,attempts&status=eq.queued&created_at=lt.${cutoff}&and=(or(started_at.is.null,started_at.lt.${cutoff}),or(queue_heartbeat_at.is.null,queue_heartbeat_at.lt.${cutoff}))&order=created_at.asc&limit=10`))
  for (const job of rows) {
    if (typeof job.id !== 'string' || typeof job.video_id !== 'string' || typeof job.upload_id !== 'string' ||
        typeof job.attempts !== 'number' || ![job.id, job.video_id, job.upload_id].every(uuid)) continue
    if (job.attempts >= maxDispatchAttempts) {
      await finishJob(env, job, job.attempts, 'failed', undefined, 'delivery_exhausted')
    } else {
      // Reserve the recovery enqueue for this sweep. If Queue.send fails,
      // the heartbeat expires and the next sweep can try again.
      const reserved = asRows(await dbRequest(env,
        `video_processing_jobs?id=eq.${encodeURIComponent(job.id)}&status=eq.queued&attempts=eq.${job.attempts}&or=(queue_heartbeat_at.is.null,queue_heartbeat_at.lt.${cutoff})`, {
          method: 'PATCH', headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ queue_heartbeat_at: new Date().toISOString() }),
        }))
      if (reserved.length === 1) await env.VIDEO_JOBS.send({ jobId: job.id, videoId: job.video_id, uploadId: job.upload_id })
    }
  }
  // An accepted job can be interrupted by a Render restart or a lost callback.
  // Reconcile only stale claims, and only when the processor positively reports
  // no active job. In-flight work retains its attempt and cannot be overwritten.
  const stale = asRows(await dbRequest(env,
    `video_processing_jobs?select=id,video_id,upload_id,attempts,started_at&status=eq.processing&started_at=lt.${cutoff}&order=started_at.asc&limit=1`))
  const job = stale[0]
  if (!job || typeof job.id !== 'string' || typeof job.video_id !== 'string' ||
      typeof job.upload_id !== 'string' || typeof job.attempts !== 'number' || typeof job.started_at !== 'string') return
  const video = await loadVideo(env, job.video_id)
  const upload = await loadUpload(env, job.upload_id)
  if (video.status !== 'processing' || upload.status !== 'processing') return
  const source = await mediaBucket(env).head(upload.source_key)
  if (!source || source.size !== upload.total_bytes) return // preserve for operator review
  if (await processorHealth(requiredEnv(env.FFMPEG_PROCESSOR_URL, 'FFMPEG_PROCESSOR_URL')) !== 'idle') return
  if (job.attempts >= maxDispatchAttempts) {
    await finishJob(env, job, job.attempts, 'failed', undefined, 'delivery_exhausted')
    return
  }
  const released = asRows(await dbRequest(env,
    `video_processing_jobs?id=eq.${encodeURIComponent(job.id)}&status=eq.processing&attempts=eq.${job.attempts}&started_at=eq.${encodeURIComponent(job.started_at)}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'queued' }),
    }))
  if (released.length === 1) await env.VIDEO_JOBS.send({ jobId: job.id, videoId: job.video_id, uploadId: job.upload_id })

}

type PurchaseOrder = {
  id: string
  buyer_id: string
  video_id: string
  provider_order_id: string | null
  amount_minor: number
  currency: string
  status: string
}

function purchaseOrderFrom(value: unknown): PurchaseOrder {
  const row = asRecord(value)
  if (
    typeof row.id !== 'string' ||
    typeof row.buyer_id !== 'string' ||
    typeof row.video_id !== 'string' ||
    (row.provider_order_id !== null && typeof row.provider_order_id !== 'string') ||
    typeof row.amount_minor !== 'number' ||
    typeof row.currency !== 'string' ||
    typeof row.status !== 'string'
  ) {
    throw new ApiError('Purchase order metadata is invalid.', 502, 'invalid_order_metadata')
  }
  return row as PurchaseOrder
}

async function loadPurchaseOrder(
  env: Env,
  orderId: string,
  buyerId?: string,
  providerOrderId?: string,
): Promise<PurchaseOrder> {
  if (orderId && !uuid(orderId)) throw new ApiError('Purchase order not found.', 404, 'not_found')
  const filters = [
    'select=id,buyer_id,video_id,provider_order_id,amount_minor,currency,status',
    orderId ? `id=eq.${encodeURIComponent(orderId)}` : '',
    buyerId ? `buyer_id=eq.${encodeURIComponent(buyerId)}` : '',
    providerOrderId ? `provider_order_id=eq.${encodeURIComponent(providerOrderId)}` : '',
    'limit=1',
  ].filter(Boolean).join('&')
  const rows = asRows(await dbRequest(env, `video_purchase_orders?${filters}`))
  if (!rows[0]) throw new ApiError('Purchase order not found.', 404, 'not_found')
  return purchaseOrderFrom(rows[0])
}

function razorpayAuthorization(env: Env): string {
  const keyId = requiredEnv(env.RAZORPAY_KEY_ID, 'RAZORPAY_KEY_ID')
  const keySecret = requiredEnv(env.RAZORPAY_KEY_SECRET, 'RAZORPAY_KEY_SECRET')
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`
}

async function razorpayRequest(env: Env, path: string, method: 'GET' | 'POST', body?: unknown): Promise<Record<string, unknown>> {
  const headers = new Headers({ Authorization: razorpayAuthorization(env) })
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    console.error('Razorpay API request failed', response.status)
    throw new ApiError('Payment provider could not process the request.', 502, 'payment_provider_error')
  }
  return asRecord(result)
}

async function createPaymentOrder(request: Request, env: Env): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required to purchase a video.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'payment-order', user.id)
  if (!paymentsEnabled(env.PAYMENTS_ENABLED)) {
    throw new ApiError('Video purchases are temporarily unavailable.', 503, 'payments_disabled')
  }
  const videoId = requiredString((await requestJson(request)).videoId, 'Video ID', 36)
  if (!uuid(videoId)) throw new ApiError('Video not found.', 404, 'not_found')
  const idempotencyKey = request.headers.get('Idempotency-Key')
  if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 128) {
    throw new ApiError('A valid Idempotency-Key header is required.')
  }
  const prepared = asRows(await dbRequest(env, 'rpc/prepare_video_purchase', {
    method: 'POST',
    body: JSON.stringify({
      p_buyer_id: user.id,
      p_video_id: videoId,
      p_idempotency_key: idempotencyKey,
    }),
  }))
  if (!prepared[0] || typeof prepared[0].order_id !== 'string') {
    throw new ApiError('Could not prepare this purchase.', 502, 'purchase_setup_failed')
  }
  const localOrder = await loadPurchaseOrder(env, prepared[0].order_id, user.id)
  if (localOrder.status === 'paid') {
    return jsonResponse(request, env, 200, { alreadyPurchased: true, orderId: localOrder.id })
  }
  if (localOrder.status !== 'pending') throw new ApiError('This purchase order is no longer available.', 409, 'order_closed')

  let providerOrderId = localOrder.provider_order_id
  if (!providerOrderId) {
    const providerOrder = await razorpayRequest(env, 'orders', 'POST', {
      amount: localOrder.amount_minor,
      currency: localOrder.currency,
      receipt: `loop_${localOrder.id.replace(/-/g, '')}`,
      notes: { video_id: localOrder.video_id },
    })
    if (typeof providerOrder.id !== 'string') {
      throw new ApiError('Payment provider returned an invalid order.', 502, 'payment_provider_error')
    }
    providerOrderId = providerOrder.id
    await dbRequest(env, 'rpc/attach_razorpay_order', {
      method: 'POST',
      body: JSON.stringify({ p_order_id: localOrder.id, p_provider_order_id: providerOrderId }),
    })
  }
  return jsonResponse(request, env, 201, {
    alreadyPurchased: false,
    orderId: localOrder.id,
    razorpayOrderId: providerOrderId,
    amount: localOrder.amount_minor,
    currency: localOrder.currency,
    keyId: requiredEnv(env.RAZORPAY_KEY_ID, 'RAZORPAY_KEY_ID'),
  })
}

async function verifyPayment(request: Request, env: Env): Promise<Response> {
  const user = await authUser(request, env)
  if (!user) throw new ApiError('Sign in is required to verify a purchase.', 401, 'unauthorized')
  await enforceRateLimit(request, env, 'payment-verify', user.id)
  if (!paymentsEnabled(env.PAYMENTS_ENABLED)) {
    throw new ApiError('Payment verification is temporarily unavailable.', 503, 'payments_disabled')
  }
  const data = await requestJson(request)
  const orderId = requiredString(data.orderId, 'Order ID', 36)
  const paymentId = requiredString(data.razorpayPaymentId, 'Payment ID', 128)
  const signature = requiredString(data.razorpaySignature, 'Payment signature', 256)
  const order = await loadPurchaseOrder(env, orderId, user.id)
  if (!order.provider_order_id) throw new ApiError('Payment order was not issued.', 409, 'order_not_issued')

  const secret = requiredEnv(env.RAZORPAY_KEY_SECRET, 'RAZORPAY_KEY_SECRET')
  const expected = await hmacHex(secret, `${order.provider_order_id}|${paymentId}`)
  if (!constantTimeEqual(signature.toLowerCase(), expected)) {
    throw new ApiError('Payment verification failed.', 400, 'invalid_payment_signature')
  }

  const payment = await razorpayRequest(env, `payments/${encodeURIComponent(paymentId)}`, 'GET')
  if (
    payment.order_id !== order.provider_order_id ||
    payment.amount !== order.amount_minor ||
    payment.currency !== order.currency ||
    payment.status !== 'captured'
  ) {
    throw new ApiError('Payment has not been captured for this order yet.', 409, 'payment_not_captured')
  }
  const purchaseId = await dbRequest(env, 'rpc/finalize_razorpay_purchase', {
    method: 'POST',
    body: JSON.stringify({ p_order_id: order.id, p_provider_payment_id: paymentId }),
  })
  if (typeof purchaseId !== 'string' || !uuid(purchaseId)) {
    throw new ApiError('Payment was verified but purchase confirmation failed.', 502, 'purchase_confirmation_failed')
  }
  return jsonResponse(request, env, 200, { verified: true, purchaseId })
}

function nestedRecord(value: Record<string, unknown>, ...path: string[]): Record<string, unknown> {
  let current: unknown = value
  for (const key of path) {
    current = asRecord(current)[key]
  }
  return asRecord(current)
}

async function handleRazorpayWebhook(request: Request, env: Env): Promise<Response> {
  const secret = requiredEnv(env.RAZORPAY_WEBHOOK_SECRET, 'RAZORPAY_WEBHOOK_SECRET')
  const rawBody = await request.text()
  if (rawBody.length > 1024 * 1024) throw new ApiError('Webhook payload is too large.', 413, 'payload_too_large')
  const suppliedSignature = request.headers.get('X-Razorpay-Signature') ?? ''
  const expectedSignature = await hmacHex(secret, rawBody)
  if (!constantTimeEqual(suppliedSignature.toLowerCase(), expectedSignature)) {
    throw new ApiError('Webhook signature is invalid.', 401, 'invalid_webhook_signature')
  }
  let decoded: unknown
  try {
    decoded = JSON.parse(rawBody) as unknown
  } catch {
    throw new ApiError('Webhook payload is invalid.')
  }
  const event = asRecord(decoded)
  const eventType = requiredString(event.event, 'Webhook event type', 128)
  const eventHeader = request.headers.get('X-Razorpay-Event-Id')
  const eventKey = eventHeader && /^[A-Za-z0-9._:-]{1,128}$/.test(eventHeader)
    ? eventHeader
    : await hmacHex(secret, rawBody)
  const existing = asRows(await dbRequest(
    env,
    `payment_webhook_events?select=event_key&event_key=eq.${encodeURIComponent(eventKey)}&limit=1`,
  ))
  if (existing.length) return jsonResponse(request, env, 200, { received: true, duplicate: true })

  if (eventType === 'payment.captured') {
    const payment = nestedRecord(event, 'payload', 'payment', 'entity')
    const providerOrderId = requiredString(payment.order_id, 'Provider order ID', 128)
    const providerPaymentId = requiredString(payment.id, 'Provider payment ID', 128)
    const order = await loadPurchaseOrder(env, '', undefined, providerOrderId)
    if (payment.amount !== order.amount_minor || payment.currency !== order.currency) {
      throw new ApiError('Captured payment amount does not match the order.', 400, 'amount_mismatch')
    }
    const result = await dbRequest(env, 'rpc/finalize_razorpay_purchase', {
      method: 'POST',
      body: JSON.stringify({ p_order_id: order.id, p_provider_payment_id: providerPaymentId }),
    })
    if (typeof result !== 'string' || !uuid(result)) {
      throw new ApiError('Could not confirm the captured payment.', 502, 'purchase_confirmation_failed')
    }
  } else if (eventType === 'refund.processed') {
    const refund = nestedRecord(event, 'payload', 'refund', 'entity')
    const paymentId = requiredString(refund.payment_id, 'Provider payment ID', 128)
    const refundId = requiredString(refund.id, 'Provider refund ID', 128)
    if (typeof refund.amount !== 'number' || !Number.isInteger(refund.amount)) {
      throw new ApiError('Refund amount is invalid.')
    }
    await dbRequest(env, 'rpc/record_razorpay_refund', {
      method: 'POST',
      body: JSON.stringify({
        p_provider_payment_id: paymentId,
        p_provider_refund_id: refundId,
        p_amount_minor: refund.amount,
      }),
    })
  }

  await dbRequest(env, 'payment_webhook_events', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify({ event_key: eventKey, event_type: eventType, processed_at: new Date().toISOString() }),
  })
  return jsonResponse(request, env, 200, { received: true })
}

function requiredMethods(request: Request, ...methods: string[]) {
  if (!methods.includes(request.method)) {
    throw new ApiError('Method not allowed.', 405, 'method_not_allowed')
  }
}

async function routeRequest(request: Request, env: Env, ctx: WorkerContext): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  const moderation = await moderationRoute(request, env)
  if (moderation) return moderation

  if (path === '/v1/webhooks/razorpay') {
    requiredMethods(request, 'POST')
    return handleRazorpayWebhook(request, env)
  }

  const processorJob = path.match(/^\/v1\/internal\/jobs\/([0-9a-f-]+)\/complete$/i)
  if (processorJob) {
    requiredMethods(request, 'POST')
    return completeProcessorJob(request, env, processorJob[1])
  }

  const playbackMatch = path.match(/^\/v1\/videos\/([0-9a-f-]+)\/playback$/i)
  if (playbackMatch) {
    requiredMethods(request, 'GET')
    return getPlayback(request, env, playbackMatch[1], ctx)
  }
  const previewMatch = path.match(/^\/v1\/videos\/([0-9a-f-]+)\/preview$/i)
  if (previewMatch) {
    requiredMethods(request, 'PUT')
    return updatePreview(request, env, previewMatch[1])
  }

  const posterMatch = path.match(/^\/v1\/videos\/([0-9a-f-]+)\/poster$/i)
  if (posterMatch) {
    requiredMethods(request, 'GET', 'PUT')
    return request.method === 'PUT' ? updatePoster(request, env, posterMatch[1]) : getPoster(request, env, posterMatch[1])
  }

  const mediaMatch = path.match(/^\/v1\/media\/([0-9a-f-]+)\/(full|preview)\/(.+)$/i)
  if (mediaMatch) {
    requiredMethods(request, 'GET', 'HEAD')
    return getMediaAsset(request, env, mediaMatch[1], mediaMatch[2], mediaMatch[3])
  }

  const videoDeleteMatch = path.match(/^\/v1\/videos\/([0-9a-f-]+)$/i)
  if (videoDeleteMatch) {
    requiredMethods(request, 'DELETE')
    return deleteCreatorVideo(request, env, videoDeleteMatch[1])
  }

  if (path === '/v1/uploads') {
    requiredMethods(request, 'POST')
    return createVideoUpload(request, env)
  }
  const uploadPartMatch = path.match(/^\/v1\/uploads\/([0-9a-f-]+)\/parts\/([0-9]+)$/i)
  if (uploadPartMatch) {
    requiredMethods(request, 'PUT')
    return putUploadPart(request, env, uploadPartMatch[1], Number(uploadPartMatch[2]))
  }
  const uploadCompleteMatch = path.match(/^\/v1\/uploads\/([0-9a-f-]+)\/complete$/i)
  if (uploadCompleteMatch) {
    requiredMethods(request, 'POST')
    return completeVideoUpload(request, env, uploadCompleteMatch[1])
  }
  const uploadMatch = path.match(/^\/v1\/uploads\/([0-9a-f-]+)$/i)
  if (uploadMatch) {
    if (request.method === 'GET') return getUpload(request, env, uploadMatch[1])
    if (request.method === 'DELETE') return deleteVideoUpload(request, env, uploadMatch[1])
    throw new ApiError('Method not allowed.', 405, 'method_not_allowed')
  }

  if (path === '/v1/stories') {
    requiredMethods(request, 'POST')
    return createStory(request, env)
  }
  const storyMediaMatch = path.match(/^\/v1\/stories\/([0-9a-f-]+)\/media$/i)
  if (storyMediaMatch) {
    requiredMethods(request, 'GET')
    return getStoryMedia(request, env, storyMediaMatch[1])
  }
  const storyMatch = path.match(/^\/v1\/stories\/([0-9a-f-]+)$/i)
  if (storyMatch) {
    requiredMethods(request, 'DELETE')
    return deleteStory(request, env, storyMatch[1])
  }

  if (path === '/v1/payments/orders') {
    requiredMethods(request, 'POST')
    return createPaymentOrder(request, env)
  }
  if (path === '/v1/payments/verify') {
    requiredMethods(request, 'POST')
    return verifyPayment(request, env)
  }

  if (path === '/health') {
    requiredMethods(request, 'GET')
    return jsonResponse(request, env, 200, { status: 'ok' })
  }
  throw new ApiError('Endpoint not found.', 404, 'not_found')
}

async function handleFetch(request: Request, env: Env, ctx: WorkerContext): Promise<Response> {
  const origin = request.headers.get('Origin')
  if (origin && !allowedOrigins(env).has(origin)) {
    return jsonResponse(request, env, 403, { error: 'Origin is not allowed.', code: 'origin_not_allowed' })
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: headersForCors(request, env) })
  }
  try {
    return await routeRequest(request, env, ctx)
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      return jsonResponse(request, env, error.status, { error: error.message, code: error.code })
    }
    console.error('Unhandled API request failure', error instanceof Error ? error.name : 'unknown')
    return jsonResponse(request, env, 500, { error: 'The request could not be completed.', code: 'internal_error' })
  }
}

async function handleQueue(batch: QueueBatch, env: Env): Promise<void> {
  for (const message of batch.messages) {
    try {
      await dispatchVideoJob(message, env)
      message.ack()
    } catch (error: unknown) {
      const attempts = message.attempts ?? 1
      const code = error instanceof ApiError ? error.code : 'unexpected_error'
      const status = error instanceof ApiError ? error.status : undefined
      const body = message.body
      const jobId = body && typeof body === 'object' && 'jobId' in body && typeof body.jobId === 'string' && uuid(body.jobId) ? body.jobId : undefined
      if (code === 'processor_busy') {
        // Capacity is not a delivery failure. Poll at a bounded cadence so an
        // idle processor is not left waiting for an exponential retry.
        const delaySeconds = 60
        console.info('Video queue deferred', { jobId, code, attempts, delaySeconds })
        // Renew a busy message before Cloudflare's configured retry limit.
        // Only acknowledge after the replacement is durably enqueued; the DB
        // claim and attempt guard still make duplicate delivery harmless.
        if (attempts >= 10 && env.VIDEO_JOBS) {
          try {
            await env.VIDEO_JOBS.send(body, { delaySeconds })
            message.ack()
            continue
          } catch {
            console.warn('Video queue renewal failed', { jobId, code: 'queue_send_failed' })
          }
        }
        message.retry({ delaySeconds })
        continue
      }
      const delaySeconds = retryDelay(attempts)
      console.error('Video queue delivery failed', { jobId, code, status, attempts, delaySeconds })
      message.retry({ delaySeconds })
    }
  }
}

export default {
  fetch: handleFetch,
  queue: handleQueue,
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const results = await Promise.allSettled([recoverQueuedJobs(env), recoverVideoRemovals(env)])
    if (results.some(result => result.status === 'rejected')) console.warn('Scheduled recovery incomplete')
  },
}


