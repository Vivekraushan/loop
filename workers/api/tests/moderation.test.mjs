import test from 'node:test'
import assert from 'node:assert/strict'
import { validateReport, moderationRoute } from '../src/moderation.ts'
const target='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const base={kind:'video',target,category:'minor_safety',details:{ageConcern:'Synthetic test only'}}
const env={APP_ORIGINS:'https://app.loop.test',SUPABASE_URL:'https://db.loop.test',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'server-only',PLAYBACK_TOKEN_SECRET:'test-secret',RATE_LIMITER:{limit:async()=>({success:true})}}
test('guest safety form validates category-specific data without authentication',()=>{
  assert.equal(validateReport(base).category,'minor_safety')
  assert.throws(()=>validateReport({...base,details:{}}))
  assert.throws(()=>validateReport({...base,category:'copyright',details:{work:'test',ownership:'test'}}))
  assert.throws(()=>validateReport({...base,category:'nonconsensual',details:{name:'test',email:'bad',person:'test',consent:'test'}}))
  assert.throws(()=>validateReport({...base,category:'reupload',details:{sourceUrl:'javascript:alert(1)'}}))
  assert.deepEqual(validateReport({...base,details:{ageConcern:'test',admin:true,reporter_hash:'spoof'}}).details,{ageConcern:'test'})
})
test('anonymous report uses server-derived hash and protected RPC',async t=>{
  const original=globalThis.fetch
  t.after(()=>{globalThis.fetch=original})
  globalThis.fetch=async(url,init)=>{
    assert.match(String(url),/rpc\/submit_moderation_case$/)
    const body=JSON.parse(init.body)
    assert.equal(body.p_category,'minor_safety');assert.match(body.p_hash,/^[a-f0-9]{64}$/)
    assert.equal(new Headers(init.headers).get('Authorization'),'Bearer server-only')
    return Response.json({id:target,dueAt:'2026-12-20T00:00:00Z'})
  }
  const response=await moderationRoute(new Request('https://api.loop.test/v1/reports',{method:'POST',body:JSON.stringify(base),headers:{'CF-Connecting-IP':'192.0.2.1'}}),env)
  assert.equal(response.status,201)
  assert.equal((await response.json()).id,target)
})
test('admin endpoints reject guests and authenticated non-admins before reading cases',async t=>{
  await assert.rejects(moderationRoute(new Request('https://api.loop.test/v1/admin/reports'),env),{status:401})
  const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original})
  globalThis.fetch=async(url)=>{
    if(String(url).endsWith('/auth/v1/user'))return Response.json({id:target})
    assert.match(String(url),/loop_admins\?/);return Response.json([])
  }
  await assert.rejects(moderationRoute(new Request('https://api.loop.test/v1/admin/reports',{headers:{Authorization:'Bearer ordinary-session'}}),env),{status:403})
})
test('oversized report rejected and rate-limited calls cannot submit',async()=>{
  await assert.rejects(moderationRoute(new Request('https://api.loop.test/v1/reports',{method:'POST',body:JSON.stringify({data:'a'.repeat(17_000)})}),env),{status:413})
  await assert.rejects(moderationRoute(new Request('https://api.loop.test/v1/reports',{method:'POST',body:JSON.stringify(base)}),{...env,RATE_LIMITER:{limit:async()=>({success:false})}}),{status:429})
})
