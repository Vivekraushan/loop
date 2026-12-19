import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { createHmac } from 'node:crypto'

const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/src/index.ts') &&
        (specifier === './shared' || specifier === './media-authorization')) return nextResolve(specifier + '.ts', context)
    return nextResolve(specifier, context)
  },
})
const worker = (await import('../src/index.ts')).default
hook.deregister()

test('preview edits require ownership and confirmation; scoped output commits atomically', async t => {
  const id = 'd69afff2-15ef-4950-ba61-5ac0a60e76e9'
  const owner = '8ab22a82-7447-4bde-92aa-eeb78e84f448'
  const other = 'c27ce15c-46ef-412b-8417-a35221d70caf'
  const prefix = 'processed/' + owner + '/' + id
  const original = prefix + '/preview/index.m3u8'
  const video = { id, creator_id: owner, status: 'ready', visibility: 'exclusive',
    hls_key: prefix + '/full/master.m3u8', preview_key: original, poster_key: prefix + '/poster.jpg',
    source_key: null, format: 'short', duration_seconds: 60, preview_seconds: 8, price_minor: 100 }
  const secret = 'fixture-processor-secret-32-letters'
  const stored = new Map(), removed = [], jobs = [], patches = []
  let outcome = 'ok'
  const packet = Buffer.alloc(188, 0); packet[0] = 0x47
  const env = {
    SUPABASE_URL: 'https://database.test', SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
    FFMPEG_PROCESSOR_URL: 'https://processor.test/process', PROCESSOR_SHARED_SECRET: secret,
    PLAYBACK_TOKEN_SECRET: 'fixture-signing-key-32-characters-only',
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    MEDIA: {
      put: async (key, buffer) => {
        assert.match(key, /\/preview-edits\/[0-9a-f-]{36}\/(index\.m3u8|segment_\d{5}\.ts)$/)
        if (outcome === 'put-error' && key.endsWith('index.m3u8')) throw new Error('fixture R2 failure')
        stored.set(key, Buffer.from(buffer))
      },
      delete: async key => { removed.push(key); stored.delete(key) },
      get: async key => stored.has(key) ? { body: new Response(stored.get(key)).body } : null,
    },
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const target = new URL(url)
    if (target.pathname === '/auth/v1/user') return Response.json({ id: new Headers(init.headers).get('Authorization').slice(7) })
    if (target.hostname === 'processor.test') {
      assert.equal(target.pathname, '/preview-edit')
      assert.equal(new Headers(init.headers).get('X-Loop-Processor-Signature'), createHmac('sha256', secret).update(init.body).digest('hex'))
      const job = JSON.parse(init.body)
      jobs.push(job); assert.equal(job.sourcePrefix, prefix + '/full')
      if (outcome === 'busy') return Response.json({}, { status: 503 })
      return Response.json({ jobId: job.jobId, videoId: outcome === 'wrong-video' ? other : id,
        segments: [{ duration: outcome === 'too-long' ? 5 : 4, data: outcome === 'not-ts' ? 'YWJj' : packet.toString('base64') },
          { duration: 1, data: packet.toString('base64') }] })
    }
    if (target.pathname === '/rest/v1/video_view_events') return new Response(null, { status: 201 })
    if (target.pathname === '/rest/v1/videos') {
      if (init.method === 'PATCH') {
        patches.push(target)
        assert.equal(target.searchParams.get('creator_id'), 'eq.' + owner)
        assert.equal(target.searchParams.get('status'), 'eq.ready')
        assert.equal(target.searchParams.get('visibility'), 'eq.exclusive')
        assert.equal(target.searchParams.get('hls_key'), 'eq.' + video.hls_key)
        assert.equal(target.searchParams.get('preview_key'), 'eq.' + video.preview_key)
        if (outcome === 'conflict') return Response.json([])
        if (outcome === 'uncertain') throw new Error('fixture DB failure')
        const body = JSON.parse(init.body)
        assert.deepEqual(Object.keys(body).sort(), ['preview_key', 'preview_seconds'])
        Object.assign(video, body)
        return Response.json([{ id }])
      }
      return Response.json([video])
    }
    throw new Error('Unexpected upstream ' + target.pathname)
  })
  const ctx = { waitUntil() {} }
  const endpoint = 'https://api.test/v1/videos/' + id + '/preview'
  const selection = { startSeconds: 5, durationSeconds: 5, confirmPublicPreview: true }
  const save = (identity, body = selection) => worker.fetch(new Request(endpoint, {
    method: 'PUT', headers: { ...(identity ? { Authorization: 'Bearer ' + identity } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), env, ctx)
  assert.equal((await save(null)).status, 401)
  assert.equal((await save(other)).status, 404)
  for (const edit of [{ ...selection, confirmPublicPreview: false }, { ...selection, startSeconds: -1 },
    { ...selection, startSeconds: 59 }, { ...selection, durationSeconds: 16 }, { ...selection, startSeconds: 1.5 }]) {
    assert.equal((await save(owner, edit)).status, 400)
  }
  video.status = 'processing'; assert.equal((await save(owner)).status, 409); video.status = 'ready'
  assert.equal(jobs.length, 0)
  for (const bad of ['busy', 'wrong-video', 'too-long', 'not-ts']) {
    outcome = bad
    assert.equal((await save(owner)).status, bad === 'busy' ? 503 : 502)
    assert.equal(stored.size, 0); assert.equal(patches.length, 0); assert.equal(video.preview_key, original)
  }
  outcome = 'ok'
  let response = await save(owner)
  assert.equal(response.status, 200)
  const first = await response.json()
  assert.equal(video.preview_key, prefix + '/preview-edits/' + first.version + '/index.m3u8')
  assert.equal(video.preview_seconds, 5)
  assert.equal(stored.size, 3); assert.equal(removed.length, 0)
  const manifest = stored.get(video.preview_key).toString()
  assert.match(manifest, /#EXTINF:4\.000000,\nsegment_00000\.ts/)
  assert.doesNotMatch(manifest, /full\/|https?:/)
  // Guest's signed preview is rooted inside the new independent edit only.
  const playback = await worker.fetch(new Request('https://api.test/v1/videos/' + id + '/playback?preview=1'), env, ctx)
  assert.equal(playback.status, 200)
  const link = (await playback.json()).manifestUrl
  const media = await worker.fetch(new Request(link), env, ctx)
  assert.equal(media.status, 200)
  assert.match(await media.text(), /\/preview\/segment_00000\.ts\?token=/)
  assert.equal((await worker.fetch(new Request(link.replace('/preview/', '/full/')), env, ctx)).status, 401)
  response = await save(owner); assert.equal(response.status, 200)
  assert.equal((await worker.fetch(new Request(link), env, ctx)).status, 401)
  assert.equal(stored.size, 3)
  const current = video.preview_key
  assert.ok(removed.every(key => key.startsWith(prefix + '/preview-edits/' + first.version + '/')))
  outcome = 'conflict'
  assert.equal((await save(owner)).status, 409); assert.equal(stored.size, 3); assert.equal(video.preview_key, current)
  outcome = 'put-error'
  assert.equal((await save(owner)).status, 500); assert.equal(stored.size, 3); assert.equal(video.preview_key, current)
  outcome = 'uncertain'
  const deletesBefore = removed.length
  assert.equal((await save(owner)).status, 500)
  assert.equal(removed.length, deletesBefore)
  assert.equal(video.hls_key, prefix + '/full/master.m3u8')
  assert.equal(video.poster_key, prefix + '/poster.jpg')
  assert.equal(video.visibility, 'exclusive')
  assert.equal(video.price_minor, 100)
})
