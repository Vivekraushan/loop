import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canReadMediaAsset,
  multipartPartsMatchReservation,
  paymentsEnabled,
  playbackModeForViewer,
} from '../src/media-authorization.ts'
import { allowedOrigins, headersForCors } from '../src/shared.ts'

const creator = 'creator-id'
const buyer = 'buyer-id'

test('exclusive playback grants full access only to the creator or an active entitlement', () => {
  assert.equal(playbackModeForViewer('exclusive', null, creator, false), 'preview')
  assert.equal(playbackModeForViewer('exclusive', buyer, creator, false), 'preview')
  assert.equal(playbackModeForViewer('exclusive', creator, creator, false), 'full')
  assert.equal(playbackModeForViewer('exclusive', buyer, creator, true), 'full')

  assert.equal(canReadMediaAsset('exclusive', 'full', null, creator, false), false)
  assert.equal(canReadMediaAsset('exclusive', 'full', buyer, creator, false), false)
  assert.equal(canReadMediaAsset('exclusive', 'full', creator, creator, false), true)
  assert.equal(canReadMediaAsset('exclusive', 'full', buyer, creator, true), true)
})

test('exclusive preview assets stay separate from full-access authorization', () => {
  assert.equal(canReadMediaAsset('exclusive', 'preview', null, creator, false), true)
  assert.equal(canReadMediaAsset('exclusive', 'preview', buyer, creator, false), true)
})

test('public playback remains available to guests', () => {
  assert.equal(playbackModeForViewer('public', null, creator, false), 'full')
  assert.equal(canReadMediaAsset('public', 'full', null, creator, false), true)
})

test('paid content remains disabled unless explicitly enabled after verification', () => {
  assert.equal(paymentsEnabled(undefined), false)
  assert.equal(paymentsEnabled('false'), false)
  assert.equal(paymentsEnabled('TRUE'), false)
  assert.equal(paymentsEnabled('true'), true)
})

test('CORS only reflects configured exact origins and supports media HEAD requests', () => {
  const env = { APP_ORIGINS: 'https://app.loop.test' }
  const allowedRequest = new Request('https://api.loop.test/v1/media', {
    headers: { Origin: 'https://app.loop.test' },
  })
  const deniedRequest = new Request('https://api.loop.test/v1/media', {
    headers: { Origin: 'https://attacker.test' },
  })

  assert.deepEqual([...allowedOrigins(env)], ['https://app.loop.test'])
  assert.equal(headersForCors(allowedRequest, env).get('Access-Control-Allow-Origin'), 'https://app.loop.test')
  assert.match(headersForCors(allowedRequest, env).get('Access-Control-Allow-Methods') ?? '', /\bHEAD\b/)
  assert.equal(headersForCors(deniedRequest, env).get('Access-Control-Allow-Origin'), null)
})

test('multipart completion requires exact R2 part confirmations and reserved byte total', () => {
  const first = { partNumber: 1, etag: 'part-a', size: 5 * 1024 * 1024 }
  const last = { partNumber: 2, etag: 'part-b', size: 1024 }
  const supplied = [{ partNumber: 1, etag: 'part-a' }, { partNumber: 2, etag: 'part-b' }]
  const total = first.size + last.size

  assert.equal(multipartPartsMatchReservation([first, last], supplied, total), true)
  assert.equal(multipartPartsMatchReservation([first, last], supplied, total + 1), false)
  assert.equal(multipartPartsMatchReservation([first, last], [{ ...supplied[0], etag: 'wrong' }, supplied[1]], total), false)
  assert.equal(multipartPartsMatchReservation([{ ...first, size: 1024 }, last], supplied, 2048), false)
  assert.equal(multipartPartsMatchReservation([{ ...first, size: 101 * 1024 * 1024 }, last], supplied, total), false)
})

// Test the actual Worker entry point without a network or deployment. The Worker
// bundler resolves extensionless imports; Node's TS loader needs explicit suffixes.
test('playback returns before analytics completes and preserves authorized manifest modes', async (t) => {
  const { registerHooks } = await import('node:module')
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/src/index.ts') &&
          (specifier === './shared' || specifier === './media-authorization')) {
        return nextResolve(specifier + '.ts', context)
      }
      return nextResolve(specifier, context)
    },
  })
  let worker
  try {
    worker = (await import('../src/index.ts')).default
  } finally {
    hook.deregister()
  }

  const videoId = 'd69afff2-15ef-4950-ba61-5ac0a60e76e9'
  const video = {
    id: videoId, creator_id: 'creator-id', status: 'ready', visibility: 'public',
    hls_key: 'videos/test/full/master.m3u8', preview_key: 'videos/test/preview/master.m3u8',
    poster_key: 'videos/test/poster.jpg', source_key: 'videos/test/source.mp4',
    format: 'short', duration_seconds: 60, preview_seconds: 15, price_minor: null,
  }
  const env = {
    SUPABASE_URL: 'https://supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'fixture-only',
    PLAYBACK_TOKEN_SECRET: 'fixture-signing-key-32-characters-only',
    RATE_LIMITER: { limit: async () => ({ success: true }) },
  }
  let releaseWrite
  let writeStarted
  let writeCount = 0
  let body
  let writeStatus = 201
  const deferredWrite = new Promise(resolve => { releaseWrite = resolve })
  const seenWrite = new Promise(resolve => { writeStarted = resolve })

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).includes('/rest/v1/videos?')) return Response.json([video])
    if (String(url).endsWith('/rest/v1/video_view_events')) {
      writeCount++
      body = JSON.parse(init.body)
      assert.equal(init.headers.get('Prefer'), 'resolution=ignore-duplicates,return=minimal')
      writeStarted()
      await deferredWrite
      return new Response(null, { status: writeStatus })
    }
    throw new Error('Unexpected test network request: ' + url)
  })

  const pending = []
  const ctx = { waitUntil: promise => pending.push(promise) }
  const request = new Request('https://api.test/v1/videos/' + videoId + '/playback',
    { headers: { 'CF-Connecting-IP': '192.0.2.1', 'User-Agent': 'loop-test' } })
  let timer
  try {
    const response = await Promise.race([
      worker.fetch(request, env, ctx),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Playback blocked on view recording')), 1000)
      }),
    ])
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.preview, false)
    assert.match(result.manifestUrl, /\/full\/master\.m3u8\?token=/)
    assert.equal(pending.length, 1)
    await seenWrite
    assert.equal(writeCount, 1)
    assert.equal(body.video_id, videoId)
    assert.equal(body.viewer_id, null)
    assert.match(body.visitor_hash, /^[a-f0-9]{64}$/)
  } finally {
    clearTimeout(timer)
    releaseWrite()
    await Promise.all(pending)
  }

  video.visibility = 'exclusive'
  writeStatus = 500 // A failed best-effort analytics write must not fail playback.
  const previewResponse = await worker.fetch(request, env, ctx)
  assert.equal(previewResponse.status, 200)
  const result = await previewResponse.json()
  assert.equal(result.preview, true)
  assert.match(result.manifestUrl, /\/preview\/master\.m3u8\?token=/)
  await Promise.all(pending)
  assert.equal(writeCount, 2)

  video.status = 'processing'
  const denied = await worker.fetch(request, env, ctx)
  assert.equal(denied.status, 409)
  assert.equal(writeCount, 2)
  assert.equal(pending.length, 2)
})

test('media skips only redundant purchase lookups and rechecks revocation on exclusive full assets', async (t) => {
  const { registerHooks } = await import('node:module')
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.endsWith('/src/index.ts') &&
          (specifier === './shared' || specifier === './media-authorization')) {
        return nextResolve(specifier + '.ts', context)
      }
      return nextResolve(specifier, context)
    },
  })
  let worker
  try {
    worker = (await import('../src/index.ts')).default
  } finally {
    hook.deregister()
  }
  const videoId = 'd69afff2-15ef-4950-ba61-5ac0a60e76e9'
  const owner = '8ab22a82-7447-4bde-92aa-eeb78e84f448'
  const buyer = 'c27ce15c-46ef-412b-8417-a35221d70caf'
  const video = {
    id: videoId, creator_id: owner, status: 'ready', visibility: 'public',
    hls_key: 'videos/test/full/master.m3u8', preview_key: 'videos/test/preview/index.m3u8',
    poster_key: 'videos/test/poster.jpg', source_key: null,
    format: 'short', duration_seconds: 60, preview_seconds: 15, price_minor: null,
  }
  let entitled = true
  let lookupCount = 0
  let mediaReads = 0
  const env = {
    SUPABASE_URL: 'https://supabase.test', SUPABASE_ANON_KEY: 'fixture-only',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-only',
    PLAYBACK_TOKEN_SECRET: 'fixture-signing-key-32-characters-only',
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    MEDIA: { get: async () => {
      mediaReads++
      return { body: new Response('#EXTM3U\n#EXTINF:4,\nsegment_00000.ts\n#EXT-X-ENDLIST').body }
    } },
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).endsWith('/auth/v1/user')) {
      const identity = new Headers(init.headers).get('Authorization')?.slice(7)
      assert.ok(identity === owner || identity === buyer)
      return Response.json({ id: identity })
    }
    if (String(url).includes('/rest/v1/videos?')) return Response.json([video])
    if (String(url).includes('/rest/v1/video_entitlements?')) {
      lookupCount++
      assert.match(String(url), /revoked_at=is.null/)
      return Response.json(entitled ? [{ buyer_id: buyer }] : [])
    }
    if (String(url).endsWith('/rest/v1/video_view_events')) return new Response(null, { status: 201 })
    throw new Error('Unexpected test network request: ' + url)
  })
  const pending = []
  const ctx = { waitUntil: promise => pending.push(promise) }
  async function init(identity, preview = false) {
    const res = await worker.fetch(new Request('https://api.test/v1/videos/' + videoId + '/playback' + (preview ? '?preview=1' : ''),
      { headers: identity ? { Authorization: 'Bearer ' + identity } : {} }), env, ctx)
    assert.equal(res.status, 200)
    return res.json()
  }
  async function asset(manifest, status = 200) {
    const res = await worker.fetch(new Request(manifest.manifestUrl), env, ctx)
    assert.equal(res.status, status)
    if (status === 200) {
      const content = await res.text()
      assert.match(content, /segment_00000\.ts\?token=/)
      return content.split('\n').find(line => line.startsWith('https://'))
    }
    return (await res.json()).code
  }
  const publicFull = await init(buyer)
  assert.equal(publicFull.preview, false)
  await asset(publicFull)
  assert.equal(lookupCount, 0)

  video.visibility = 'exclusive'
  entitled = false
  // A token minted before the visibility change cannot bypass the current policy.
  assert.equal(await asset(publicFull, 403), 'purchase_required')
  assert.equal(lookupCount, 1)
  const exclusivePreview = await init(buyer, true)
  assert.equal(exclusivePreview.preview, true)
  const previewSegment = await asset(exclusivePreview)
  assert.equal(lookupCount, 1)
  const segmentReply = await worker.fetch(new Request(previewSegment), env, ctx)
  assert.equal(segmentReply.status, 200)
  assert.equal(lookupCount, 1)
  const ownerFull = await init(owner)
  await asset(ownerFull)
  assert.equal(lookupCount, 1)

  entitled = true
  const purchasedFull = await init(buyer)
  assert.equal(purchasedFull.preview, false)
  const boughtSegment = await asset(purchasedFull)
  assert.equal(lookupCount, 3)
  const before = mediaReads
  entitled = false
  const denied = await worker.fetch(new Request(boughtSegment), env, ctx)
  assert.equal(denied.status, 403)
  assert.equal(lookupCount, 4)
  assert.equal(mediaReads, before)
  video.preview_key = 'videos/test/preview-new/index.m3u8'
  assert.equal(await asset(exclusivePreview, 401), 'invalid_playback_token')
  video.status = 'failed'
  assert.equal(await asset(ownerFull, 404), 'video_not_ready')
  await Promise.all(pending)
})
