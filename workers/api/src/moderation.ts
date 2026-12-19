import { ApiError, asRecord, asRows, authUser, dbRequest, hmacHex, jsonResponse, requiredEnv, requiredString, uuid, type Env } from './shared.ts'

const categories = ['nonconsensual', 'minor_safety', 'copyright', 'reupload', 'spam', 'technical', 'harassment', 'unsafe', 'sexual_content', 'other']
const kinds = ['video','story']
async function boundedJson(request: Request) {
  const reader = request.body?.getReader()
  if (!reader) throw new ApiError('A request body is required.')
  const decoder = new TextDecoder()
  let text = '', size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > 16_384) { await reader.cancel(); throw new ApiError('Report is too large.', 413, 'payload_too_large') }
    text += decoder.decode(value,{stream:true})
  }
  try { return asRecord(JSON.parse(text + decoder.decode())) } catch { throw new ApiError('Invalid request body.') }
}
function oneOf(value: unknown, choices: string[], label: string): string {
  if (typeof value !== 'string' || !choices.includes(value)) throw new ApiError('Invalid ' + label + '.')
  return value
}
function validId(value: unknown): string {
  if (typeof value !== 'string' || !uuid(value)) throw new ApiError('Enter a valid post ID or link.')
  return value.toLowerCase()
}
function field(value: unknown, label: string, max = 1000, min = 1) {
  return requiredString(value, label, max, min)
}
export function validateReport(body: Record<string, unknown>) {
  const kind = oneOf(body.kind,kinds,'post type')
  const target = validId(body.target)
  const category = oneOf(body.category,categories,'category')
  const details: Record<string, string | boolean> = {}
  const input = asRecord(body.details ?? {})
  const optional = (key: string, max = 1000) => { if (input[key] !== undefined && input[key] !== '') details[key] = field(input[key],key,max) }
  const required = (key: string, label: string, max = 1000) => { details[key] = field(input[key],label,max) }
  optional('description',2000)
  if (category === 'nonconsensual') {
    required('name','Your name',160); required('email','Email address',254)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(details.email))) throw new ApiError('Enter a valid email address.')
    required('person','Which person appears in the post'); required('consent','Consent claim')
  } else if (category === 'minor_safety') {
    required('ageConcern','Age concern'); optional('evidence',2000)
  } else if (category === 'copyright') {
    required('work','Original work'); required('ownership','Ownership basis')
    if (input.goodFaith !== true || input.accurate !== true) throw new ApiError('Both copyright declarations are required.')
    details.goodFaith=true;details.accurate=true
  } else if (category === 'reupload') {
    required('sourceUrl','Original source URL',1800)
    try { const url=new URL(String(details.sourceUrl)); if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw new Error() } catch { throw new ApiError('Enter a valid original source URL.') }
    optional('evidence',2000)
  } else if (category === 'spam') { required('reason','Reason') }
  return { kind, target, category, details }
}
async function rpc(env: Env, name: string, body: Record<string,unknown>) {
  return asRecord(await dbRequest(env,'rpc/'+name,{method:'POST',body:JSON.stringify(body)}))
}
async function admin(request: Request, env: Env) {
  const user = await authUser(request,env)
  if (!user) throw new ApiError('Sign in is required.',401,'unauthorized')
  const rows=asRows(await dbRequest(env,'loop_admins?select=user_id&user_id=eq.'+encodeURIComponent(user.id)+'&limit=1'))
  if (!rows.length) throw new ApiError('Administrator access required.',403,'forbidden')
  return user
}
function checkResult(result: Record<string,unknown>) {
  if (result.error==='rate_limited') throw new ApiError('Too many reports. Please try again later.',429,'rate_limited')
  if (result.error==='not_found') throw new ApiError('Post or report not found.',404,'not_found')
  if (result.error==='urgent_open') throw new ApiError('Resolve all other urgent reports before restoring this post.',409,'urgent_open')
  if (result.error) throw new ApiError('The moderation action was not completed.',409,'moderation_error')
  return result
}
export async function moderationRoute(request: Request, env: Env): Promise<Response | null> {
  const url=new URL(request.url), path=url.pathname
  if (path==='/v1/reports') {
    if (request.method!=='POST') throw new ApiError('Method not allowed.',405,'method_not_allowed')
    const data=validateReport(await boundedJson(request))
    // The trusted Cloudflare address is hashed, never stored in plaintext.
    const hash=await hmacHex(requiredEnv(env.PLAYBACK_TOKEN_SECRET,'PLAYBACK_TOKEN_SECRET'),'guest-report:'+ (request.headers.get('CF-Connecting-IP') ?? 'unknown'))
    if (!env.RATE_LIMITER || !(await env.RATE_LIMITER.limit({key:hash})).success) throw new ApiError('Too many requests. Please try again later.',429,'rate_limited')
    const result=checkResult(await rpc(env,'submit_moderation_case',{p_kind:data.kind,p_target:data.target,p_category:data.category,p_details:data.details,p_hash:hash}))
    return jsonResponse(request,env,201,result)
  }
  if (path==='/v1/moderation/notices') {
    if (request.method!=='GET') throw new ApiError('Method not allowed.',405,'method_not_allowed')
    const user=await authUser(request,env)
    if (!user) throw new ApiError('Sign in required.',401,'unauthorized')
    const rows=asRows(await dbRequest(env,'moderation_notices?select=id,target_kind,target_id,category,message,created_at&creator_id=eq.'+encodeURIComponent(user.id)+'&order=created_at.desc&limit=100'))
    return jsonResponse(request,env,200,rows)
  }
  if (!path.startsWith('/v1/admin/')) return null
  const user=await admin(request,env)
  if (request.method==='GET') {
    const page=Number(url.searchParams.get('page')??0)
    if (!Number.isSafeInteger(page)||page<0||page>1000) throw new ApiError('Invalid page.')
    const pagination='&limit=50&offset='+page*50
    if(path==='/v1/admin/session') return jsonResponse(request,env,200,{admin:true})
    if(path==='/v1/admin/reports') {
      const status=oneOf(url.searchParams.get('status')??'open',['open','resolved','all'],'status')
      const rows=asRows(await dbRequest(env,'moderation_cases?select=id,target_kind,target_id,category,details,created_at,due_at,status,resolution,resolved_at&order=due_at.asc,id.asc'+(status==='all'?'':'&status=eq.'+status)+pagination))
      return jsonResponse(request,env,200,rows)
    }
    if(path==='/v1/admin/posts') {
      const kind=oneOf(url.searchParams.get('kind')??'video',kinds,'post type')
      const id=url.searchParams.get('id')
      const fields=kind==='video'?'id,title,status,moderation_state,created_at':'id,media_type,moderation_state,created_at,expires_at'
      const rows=asRows(await dbRequest(env,(kind==='video'?'videos':'stories')+'?select='+fields+'&order=created_at.desc,id.asc'+(id?'&id=eq.'+validId(id):'')+pagination))
      return jsonResponse(request,env,200,rows)
    }
    if(path==='/v1/admin/audit') {
      const rows=asRows(await dbRequest(env,'moderation_audit?select=id,target_kind,target_id,case_id,action,reason,created_at&order=created_at.desc,id.desc'+pagination))
      return jsonResponse(request,env,200,rows)
    }
  }
  if(path==='/v1/admin/actions' && request.method==='POST') {
    const body=await boundedJson(request)
    const result=checkResult(await rpc(env,'moderate_post',{p_admin:user.id,p_kind:oneOf(body.kind,kinds,'post type'),p_target:validId(body.target),p_action:oneOf(body.action,['hold','remove','restore','resolve'],'action'),p_reason:field(body.reason,'Review reason',1000,3),p_case:body.caseId?validId(body.caseId):null}))
    return jsonResponse(request,env,200,result)
  }
  throw new ApiError('Endpoint not found.',404,'not_found')
}
