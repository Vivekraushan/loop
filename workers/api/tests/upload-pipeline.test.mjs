import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { createHmac } from 'node:crypto'
const hook = registerHooks({resolve(specifier,context,nextResolve){
  if(context.parentURL?.endsWith('/src/index.ts') && ['./shared','./media-authorization'].includes(specifier)) return nextResolve(specifier+'.ts',context)
  return nextResolve(specifier,context)
}})
const worker=(await import('../src/index.ts')).default
hook.deregister()
const owner='8ab22a82-7447-4bde-92aa-eeb78e84f448',videoId='d69afff2-15ef-4950-ba61-5ac0a60e76e9',uploadId='892a84d3-9e27-4624-811f-10754996a45f',jobId='402c5793-9511-421a-8c09-a76169744d23'
const prefix='processed/'+owner+'/'+videoId, source='uploads/'+owner+'/'+videoId+'/source'
const secret='fixture-processor-secret-32-chars'

test('P0 upload and queue: strict byte reservation, one-second clip, backoff, uncertain delivery and stale callback isolation',async t=>{
  const job={id:jobId,video_id:videoId,upload_id:uploadId,status:'queued',attempts:0,started_at:'2026-12-18T00:00:00Z',error_code:null}
  const video={id:videoId,creator_id:owner,status:'processing',visibility:'public',hls_key:null,preview_key:null,poster_key:null,source_key:source,format:'short',duration_seconds:36,preview_seconds:15,price_minor:null}
  const upload={id:uploadId,video_id:videoId,user_id:owner,source_key:source,multipart_upload_id:'fixture',total_bytes:20,status:'uploading',expires_at:'2099-01-01T00:00:00Z'}
  const created=[], parts=[], deletes=[], queued=[], published=[], posts=[]
  let health='idle', delivery='accepted', stored=true, recoveryQuery=''
  const env={SUPABASE_URL:'https://db.test',SUPABASE_ANON_KEY:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',PLAYBACK_TOKEN_SECRET:'fixture-signing-key-32-characters-only',PROCESSOR_SHARED_SECRET:secret,FFMPEG_PROCESSOR_URL:'https://processor.test/process',API_ORIGIN:'https://api.test',
    RATE_LIMITER:{limit:async()=>({success:true})},VIDEO_JOBS:{send:async (x,options)=>queued.push(options ? {message:x,options} : x)},
    MEDIA:{head:async key=>key===source?(stored?{size:upload.total_bytes}:null):{size:100},createMultipartUpload:async()=>({uploadId:'fixture',abort:async()=>{}}),resumeMultipartUpload:()=>({uploadPart:async(n,buf)=>{parts.push([n,buf.byteLength]);return {partNumber:n,etag:'x',size:buf.byteLength}}}),delete:async key=>deletes.push(key)}}
  t.mock.method(globalThis,'fetch',async(url,init={})=>{
    const u=new URL(url),p=u.pathname
    if(p==='/auth/v1/user')return Response.json({id:owner})
    if(u.hostname==='processor.test'){
      if(p==='/health')return health==='unavailable'?Response.json({status:'warming'},{status:502}):Response.json({status:'ok',activeJobs:health==='busy'?1:0})
      assert.equal(p,'/process');const body=JSON.parse(init.body);posts.push(body)
      assert.equal(new Headers(init.headers).get('X-Loop-Processor-Signature'),createHmac('sha256',secret).update(init.body).digest('hex'))
      if(delivery==='lost')throw new Error('fixture timeout')
      if(delivery==='busy')return Response.json({error:'Processor is busy.'},{status:503})
      return Response.json({accepted:true},{status:202})
    }
    if(p.endsWith('/rpc/create_video_upload_declared')){created.push(JSON.parse(init.body));return Response.json(uploadId)}
    if(p.endsWith('/rpc/finalize_video_processing_job')){
      const a=JSON.parse(init.body);published.push(a)
      if(a.p_attempt!==job.attempts)return Response.json('stale')
      if(job.status==='ready')return Response.json('already_ready')
      job.status=a.p_status;job.error_code=a.p_error_code;video.status=a.p_status;upload.status=a.p_status
      return Response.json(a.p_status)
    }
    if(p.endsWith('/video_processing_jobs')){
      if(init.method==='PATCH'){
        const filters=u.searchParams
        if(filters.get('status')!=='eq.'+job.status||filters.get('attempts')!=='eq.'+job.attempts)return Response.json([])
        Object.assign(job,JSON.parse(init.body));return Response.json([job])
      }
      if(u.searchParams.has('status')){
        const target=u.searchParams.get('status')
        if(target==='eq.queued') recoveryQuery=u.searchParams.get('and')??''
        return Response.json(target==='eq.'+job.status?[job]:[])
      }
      return Response.json([job])
    }
    if(p.endsWith('/video_removal_cleanup'))return Response.json([])
    if(p.endsWith('/video_uploads'))return Response.json(u.searchParams.has('id')?[upload]:[])
    if(p.endsWith('/videos'))return Response.json([video])
    throw new Error('Unexpected fixture request '+p)
  })
  const request=(path,method,body)=>worker.fetch(new Request('https://api.test'+path,{method,headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:typeof body==='string'||body instanceof Uint8Array?body:JSON.stringify(body)}),env)
  const spec={contentDeclaration:'v1',title:'fixture',format:'short',durationSeconds:1,category:'General',totalBytes:524288000,contentType:'video/mp4'}
  assert.equal((await request('/v1/uploads','POST',{...spec,contentDeclaration:undefined})).status,400)
  assert.equal(created.length,0)
  assert.equal((await request('/v1/uploads','POST',spec)).status,201)
  assert.equal(created[0].p_declaration_version,'v1')
  assert.equal(created[0].p_preview_seconds,1)
  assert.equal((await request('/v1/uploads','POST',{...spec,totalBytes:524288001})).status,400)
  assert.equal((await request('/v1/uploads','POST',{...spec,durationSeconds:0})).status,400)
  assert.equal((await request('/v1/uploads/'+uploadId+'/parts/2','PUT',new Uint8Array(20))).status,400)
  assert.equal((await request('/v1/uploads/'+uploadId+'/parts/1','PUT',new Uint8Array(21))).status,413)
  assert.equal((await request('/v1/uploads/'+uploadId+'/parts/1','PUT',new Uint8Array(19))).status,400)
  assert.equal((await request('/v1/uploads/'+uploadId+'/parts/1','PUT',new Uint8Array(20))).status,200)
  assert.deepEqual(parts,[[1,20]])
  upload.status='processing'
  async function consume(attempts=1){const out=[];await worker.queue({messages:[{body:{jobId,videoId,uploadId},attempts,ack:()=>out.push('ack'),retry:x=>out.push(x.delaySeconds)}]},env);return out}
  health='busy'; assert.deepEqual(await consume(3),[60]);assert.equal(job.attempts,0);assert.equal(posts.length,0)
  assert.deepEqual(await consume(10),['ack'])
  assert.deepEqual(queued,[{message:{jobId,videoId,uploadId},options:{delaySeconds:60}}])
  assert.equal(job.attempts,0);assert.equal(posts.length,0);assert.ok(job.queue_heartbeat_at)
  queued.length=0
  const send=env.VIDEO_JOBS.send;env.VIDEO_JOBS.send=async()=>{throw new Error('queue unavailable')}
  assert.deepEqual(await consume(10),[60]);assert.equal(job.attempts,0)
  env.VIDEO_JOBS.send=send
  health='unavailable';assert.deepEqual(await consume(),[30]);assert.equal(job.status,'queued');assert.equal(job.attempts,1)
  health='idle';delivery='lost';assert.deepEqual(await consume(2),['ack']);assert.equal(job.status,'processing');assert.equal(job.attempts,2)
  assert.deepEqual(await consume(3),['ack']);assert.equal(posts.length,1)
  async function complete(attempt,status){
    const body=JSON.stringify({jobId,videoId,attempt,status,hlsKey:prefix+'/full/master.m3u8',posterKey:prefix+'/poster.jpg',previewKey:prefix+'/preview/index.m3u8',durationSeconds:2,errorCode:'video_probe_failed'})
    return worker.fetch(new Request('https://api.test/v1/internal/jobs/'+jobId+'/complete',{method:'POST',body,headers:{'X-Loop-Processor-Signature':createHmac('sha256',secret).update(body).digest('hex')}}),env)
  }
  assert.equal((await complete(1,'ready')).status,200);assert.equal(published.length,0);assert.equal(deletes.length,0)
  assert.equal((await complete(2,'ready')).status,200);assert.equal(published[0].p_preview_seconds,2);assert.deepEqual(deletes,[source]);assert.equal(job.status,'ready')
  assert.equal((await complete(2,'failed')).status,200);assert.equal(published.length,1)
  // Exhaustion fails explicitly, and does not discard the original.
  job.status='queued';job.attempts=9;upload.status='processing';video.status='processing';health='unavailable'
  assert.deepEqual(await consume(10),['ack']);assert.equal(job.status,'failed');assert.equal(job.error_code,'delivery_exhausted');assert.equal(deletes.length,1)
  job.status='queued';job.attempts=6;upload.status='processing';video.status='processing';health='idle'
  await worker.scheduled({},env);assert.deepEqual(queued,[{jobId,videoId,uploadId}]);assert.equal(job.status,'queued');assert.match(recoveryQuery,/queue_heartbeat_at/)
})

test('creator removal uses authenticated owner, rejects protection, retries bounded storage cleanup',async t=>{
  const requestBody=[]
  let outcome='protected', abortCount=0, failDelete=true, caseOpen=false
  const row={video_id:videoId,creator_id:owner,multipart_upload_id:'synthetic-multipart',next_attempt_at:'2020-01-01T00:00:00Z',first_pass_at:null,completed_at:null}
  const unrelated='processed/'+owner+'/00000000-0000-4000-8000-000000000000/keep'
  const objects=new Set([source,prefix+'/full/master.m3u8',unrelated])
  const env={SUPABASE_URL:'https://db.test',SUPABASE_ANON_KEY:'fixture',SUPABASE_SERVICE_ROLE_KEY:'fixture',PLAYBACK_TOKEN_SECRET:'fixture-signing-key-32-characters-only',
    RATE_LIMITER:{limit:async()=>({success:true})},
    MEDIA:{
      resumeMultipartUpload:()=>({abort:async()=>{abortCount++;if(abortCount>1)throw Error('abort: not found (10024)')}}),
      list:async({prefix:target,limit})=>({objects:[...objects].filter(key=>key.startsWith(target)).slice(0,limit).map(key=>({key})),truncated:false}),
      delete:async keys=>{if(failDelete)throw Error('fixture storage outage');for(const key of keys)objects.delete(key)}
    }
  }
  t.mock.method(globalThis,'fetch',async(url,init={})=>{
    const u=new URL(url),p=u.pathname
    if(p==='/auth/v1/user')return Response.json({id:owner})
    if(p.endsWith('/moderation_cases')){assert.equal(u.searchParams.get('target_id'),'eq.'+videoId);return Response.json(caseOpen?[{id:'synthetic-case'}]:[])}
    if(p.endsWith('/rpc/reserve_video_removal')){requestBody.push(JSON.parse(init.body));return Response.json(outcome)}
    if(p.endsWith('/video_removal_cleanup')){
      if(init.method==='PATCH'){Object.assign(row,JSON.parse(init.body));return Response.json([row])}
      return Response.json(row.completed_at?[]:[row])
    }
    throw Error('Unexpected fixture request '+p)
  })
  const request=(auth=true)=>worker.fetch(new Request('https://api.test/v1/videos/'+videoId,{method:'DELETE',headers:auth?{Authorization:'Bearer fixture'}:{}}),env)
  assert.equal((await request(false)).status,401)
  assert.equal(requestBody.length,0)
  caseOpen=true;assert.equal((await request()).status,409);assert.equal(requestBody.length,0)
  caseOpen=false
  assert.equal((await request()).status,409)
  assert.deepEqual(requestBody[0],{p_video_id:videoId,p_creator_id:owner,p_upload_id:null})
  outcome='active';assert.equal((await request()).status,409)
  outcome='not_found';assert.equal((await request()).status,404)
  outcome='accepted';const response=await request();assert.equal(response.status,202);assert.deepEqual(await response.json(),{deleted:true,cleanupPending:true})
  // No media is removed merely by accepting a reservation.
  assert.equal(objects.size,3)
  await worker.scheduled({},env)
  assert.equal(objects.size,3);assert.equal(row.completed_at,null);assert.equal(row.first_pass_at,null)
  failDelete=false;row.next_attempt_at='2020-01-01T00:00:00Z'
  await worker.scheduled({},env)
  assert.deepEqual([...objects],[unrelated]);assert.equal(row.first_pass_at,null)
  row.next_attempt_at='2020-01-01T00:00:00Z';await worker.scheduled({},env)
  assert.ok(row.first_pass_at);assert.equal(row.completed_at,null)
  // A late write is removed during the delayed verification pass.
  objects.add(prefix+'/late-segment.ts');row.next_attempt_at='2020-01-01T00:00:00Z'
  await worker.scheduled({},env);assert.deepEqual([...objects],[unrelated]);assert.equal(row.completed_at,null)
  row.next_attempt_at='2020-01-01T00:00:00Z';await worker.scheduled({},env)
  assert.ok(row.completed_at);assert.deepEqual([...objects],[unrelated])
})

