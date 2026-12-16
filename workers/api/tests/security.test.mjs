import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canReadMediaAsset,
  multipartPartsMatchReservation,
  paymentsEnabled,
  playbackModeForViewer,
} from '../src/media-authorization.ts'
import { allowedOrigins, headersForCors, playbackDeliveryBaseUrl } from '../src/shared.ts'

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

test('Bunny delivery base accepts only an HTTPS origin and falls back to the Worker', () => {
  assert.equal(
    playbackDeliveryBaseUrl('https://api.loop.test/v1/playback').origin,
    'https://api.loop.test',
  )
  assert.equal(
    playbackDeliveryBaseUrl('https://api.loop.test/v1/playback', 'https://media.loop.test').origin,
    'https://media.loop.test',
  )
  for (const invalid of [
    'http://media.loop.test',
    'https://user:pass@media.loop.test',
    'https://media.loop.test/path',
    'https://media.loop.test/?token=bad',
    'not-a-url',
  ]) {
    assert.throws(() => playbackDeliveryBaseUrl('https://api.loop.test', invalid))
  }
})
