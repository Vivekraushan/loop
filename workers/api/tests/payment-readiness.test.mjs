import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac } from 'node:crypto'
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
const sign = (key, value) => createHmac('sha256', key).update(value).digest('hex')

test('checkout off switch, payment verification and authenticated webhook cases use only fixtures', async t => {
  const buyer = '8ab22a82-7447-4bde-92aa-eeb78e84f448'
  const order = { id: 'd69afff2-15ef-4950-ba61-5ac0a60e76e9', buyer_id: buyer,
    video_id: 'c27ce15c-46ef-412b-8417-a35221d70caf', provider_order_id: 'order_fixture',
    amount_minor: 5000, currency: 'INR', status: 'pending' }
  const purchaseId = 'f7ed6c78-6583-43dc-8e67-e39c8a5a62cb'
  const env = { PAYMENTS_ENABLED: 'false', SUPABASE_URL: 'https://database.test',
    SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
    PLAYBACK_TOKEN_SECRET: 'fixture-signing-key-32-characters-only',
    RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'fixture-api-secret',
    RAZORPAY_WEBHOOK_SECRET: 'fixture-webhook-secret',
    RATE_LIMITER: { limit: async () => ({ success: true }) } }
  let providerReads = 0, finalizations = 0, refunds = 0
  let providerStatus = 'authorized', providerAmount = order.amount_minor
  const events = new Set()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    // Intercept every fetch. This test never contacts Razorpay or Supabase.
    const target = new URL(url)
    if (target.hostname === 'api.razorpay.com') {
      providerReads++
      assert.equal(target.pathname, '/v1/payments/pay_fixture')
      return Response.json({ id: 'pay_fixture', order_id: order.provider_order_id, amount: providerAmount, currency: 'INR', status: providerStatus })
    }
    assert.equal(target.hostname, 'database.test')
    if (target.pathname === '/auth/v1/user') return Response.json({ id: buyer })
    if (target.pathname === '/rest/v1/video_purchase_orders') return Response.json([order])
    if (target.pathname === '/rest/v1/rpc/finalize_razorpay_purchase') { finalizations++; return Response.json(purchaseId) }
    if (target.pathname === '/rest/v1/rpc/record_razorpay_refund') { refunds++; assert.equal(JSON.parse(init.body).p_amount_minor, 5000); return Response.json(purchaseId) }
    if (target.pathname === '/rest/v1/payment_webhook_events') {
      if (init.method === 'POST') { events.add(JSON.parse(init.body).event_key); return new Response(null, { status: 201 }) }
      return Response.json(events.has(target.searchParams.get('event_key').slice(3)) ? [{ event_key: 'fixture' }] : [])
    }
    throw new Error('Unexpected fixture request: ' + target.pathname)
  })
  const ctx = { waitUntil() {} }
  const call = (path, data, headers = {}) => worker.fetch(new Request('https://api.test'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers}, body:JSON.stringify(data)}),env,ctx)
  const auth = { Authorization:'Bearer fixture-user' }
  const validSignature = sign(env.RAZORPAY_KEY_SECRET, order.provider_order_id+'|pay_fixture')
  const payment = { orderId: order.id, razorpayPaymentId:'pay_fixture', razorpaySignature:validSignature }
  assert.equal((await call('/v1/payments/orders',{videoId:order.video_id},auth)).status,503)
  assert.equal((await call('/v1/payments/verify',payment,auth)).status,503)
  assert.equal(providerReads,0)
  assert.equal(finalizations,0)

  // Test-mode flag only in this in-memory fixture.
  env.PAYMENTS_ENABLED = 'true'
  assert.equal((await call('/v1/payments/verify',payment)).status,401)
  assert.equal((await call('/v1/payments/verify',{...payment,razorpaySignature:'wrong'},auth)).status,400)
  assert.equal(providerReads,0)
  assert.equal((await call('/v1/payments/verify',payment,auth)).status,409)
  providerStatus='captured'; providerAmount=4999
  assert.equal((await call('/v1/payments/verify',payment,auth)).status,409)
  assert.equal(finalizations,0)
  providerAmount=5000
  assert.equal((await call('/v1/payments/verify',payment,auth)).status,200)
  assert.equal(finalizations,1)

  const captured = amount => ({event:'payment.captured',payload:{payment:{entity:{id:'pay_fixture',order_id:order.provider_order_id,amount,currency:'INR'}}}})
  const webhook = async (data, eventId, good=true) => call('/v1/webhooks/razorpay',data,{
    'X-Razorpay-Event-Id':eventId,
    'X-Razorpay-Signature':good?sign(env.RAZORPAY_WEBHOOK_SECRET,JSON.stringify(data)):'wrong',
  })
  assert.equal((await webhook(captured(5000),'event_bad',false)).status,401)
  assert.equal((await webhook(captured(4999),'event_mismatch')).status,400)
  assert.equal(finalizations,1)
  assert.equal((await webhook(captured(5000),'event_capture')).status,200)
  assert.equal(finalizations,2)
  const duplicate=await webhook(captured(5000),'event_capture')
  assert.equal((await duplicate.json()).duplicate,true)
  assert.equal(finalizations,2)
  const refund = {event:'refund.processed',payload:{refund:{entity:{id:'rfnd_fixture',payment_id:'pay_fixture',amount:5000}}}}
  assert.equal((await webhook(refund,'event_refund')).status,200)
  assert.equal(refunds,1)
  assert.equal((await webhook(refund,'event_refund')).status,200)
  assert.equal(refunds,1)
})
