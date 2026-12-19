import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/src/index.ts') &&
      (specifier === './shared' || specifier === './media-authorization')) return nextResolve(specifier + '.ts', context)
    return nextResolve(specifier, context)
  },
})
const worker = (await import('../src/index.ts')).default
hook.deregister()

// Small real JPEG generated from a solid synthetic 4x4 test image.
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwC1RRRXMeOf/9k=', 'base64')

test('creator poster edit is owner-only, bounded, conditional and preserves original media', async t => {
  const id = 'd69afff2-15ef-4950-ba61-5ac0a60e76e9'
  const owner = '8ab22a82-7447-4bde-92aa-eeb78e84f448'
  const other = 'c27ce15c-46ef-412b-8417-a35221d70caf'
  const prefix = 'processed/' + owner + '/' + id
  const original = prefix + '/poster.jpg'
  const video = { id, creator_id: owner, status: 'ready', visibility: 'public',
    hls_key: prefix + '/full/master.m3u8', preview_key: prefix + '/preview/index.m3u8',
    poster_key: original, source_key: null, format: 'short', duration_seconds: 60,
    preview_seconds: 15, price_minor: null }
  const writes = [], deletes = [], patches = []
  let outcome = 'ok'
  const env = {
    SUPABASE_URL: 'https://database.test', SUPABASE_ANON_KEY: 'fixture',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture',
    PLAYBACK_TOKEN_SECRET: 'fixture-signing-key-32-characters-only',
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    MEDIA: {
      put: async (key, bytes, opts) => {
        writes.push(key)
        assert.equal(opts.httpMetadata.contentType, 'image/jpeg')
        assert.deepEqual(Buffer.from(bytes), jpeg)
      },
      delete: async key => { deletes.push(key) },
      get: async () => ({ body: new Response(jpeg).body }),
    },
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const target = new URL(url)
    if (target.pathname === '/auth/v1/user') return Response.json({ id: new Headers(init.headers).get('Authorization').slice(7) })
    if (target.pathname !== '/rest/v1/videos') throw new Error('Unexpected database request')
    if (init.method === 'PATCH') {
      patches.push(target)
      assert.equal(target.searchParams.get('creator_id'), 'eq.' + owner)
      assert.equal(target.searchParams.get('status'), 'eq.ready')
      assert.equal(target.searchParams.get('poster_key'), 'eq.' + video.poster_key)
      if (outcome === 'conflict') return Response.json([])
      if (outcome === 'uncertain') throw new Error('Fixture database connection interrupted')
      const body = JSON.parse(init.body)
      assert.deepEqual(Object.keys(body), ['poster_key'])
      video.poster_key = body.poster_key
      return Response.json([{ id }])
    }
    return Response.json([video])
  })
  const ctx = { waitUntil() {} }
  const endpoint = 'https://api.test/v1/videos/' + id + '/poster'
  const save = (identity, body = jpeg, contentType = 'image/jpeg') => worker.fetch(new Request(endpoint, {
    method: 'PUT', headers: { ...(identity ? { Authorization: 'Bearer ' + identity } : {}), 'Content-Type': contentType }, body,
  }), env, ctx)
  assert.equal((await save(null)).status, 401)
  assert.equal((await save(other)).status, 404)
  assert.equal((await save(owner, Buffer.from('fake'))).status, 400)
  assert.equal((await save(owner, jpeg, 'image/png')).status, 415)
  assert.equal((await save(owner, Buffer.alloc(512 * 1024 + 1))).status, 413)
  video.status = 'processing'
  assert.equal((await save(owner)).status, 409)
  video.status = 'ready'
  assert.equal(writes.length, 0)
  assert.equal(patches.length, 0)

  let response = await save(owner)
  assert.equal(response.status, 200)
  const first = await response.json()
  assert.equal(video.poster_key, prefix + '/posters/' + first.version + '.jpg')
  assert.equal(writes.length, 1)
  assert.deepEqual(deletes, []) // original default poster remains intact
  response = await save(owner)
  assert.equal(response.status, 200)
  const second = await response.json()
  const current = prefix + '/posters/' + second.version + '.jpg'
  assert.equal(video.poster_key, current)
  assert.deepEqual(deletes, [prefix + '/posters/' + first.version + '.jpg'])

  outcome = 'conflict'
  assert.equal((await save(owner)).status, 409)
  assert.equal(video.poster_key, current)
  assert.equal(deletes.at(-1), writes.at(-1))
  outcome = 'uncertain'
  const count = deletes.length
  assert.equal((await save(owner)).status, 500)
  assert.equal(deletes.length, count) // do not delete a potentially published key
  const poster = await worker.fetch(new Request(endpoint), env, ctx)
  assert.equal(poster.status, 200)
  assert.equal(poster.headers.get('Content-Type'), 'image/jpeg')
  assert.equal(poster.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(video.hls_key, prefix + '/full/master.m3u8')
  assert.equal(video.preview_key, prefix + '/preview/index.m3u8')
})
