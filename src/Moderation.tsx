import { useEffect, useState, type FormEvent } from 'react'
import { apiFetch, getApiBaseUrl } from './lib/api'
import { supabase } from './lib/supabase'
import './Moderation.css'

const reportCategories = [
  ['nonconsensual',"I'm the person in the post / no consent"],
  ['minor_safety','Wrong age / suspected minor'],
  ['copyright','Copyright / rights holder'],
  ['reupload','Re-uploaded from another site'],
  ['spam','Mislabelled / spam'],
  ['technical','Technical problem / duplicate'],
  ['harassment','Harassment'],
  ['unsafe','Unsafe content'],
  ['sexual_content','Inappropriate explicit content'],
  ['other','Other concern'],
]
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const params = new URLSearchParams(window.location.search)
function label(value: string) { return reportCategories.find(c=>c[0]===value)?.[1] ?? value }
function errorText(error: unknown) { return error instanceof Error ? error.message : 'The request could not be completed.' }
function targetId(value: string, kind: string) {
  const trimmed=value.trim()
  if(uuid.test(trimmed)) return trimmed
  try {
    const url=new URL(trimmed)
    if (![location.origin,'https://onlyloop.in','https://www.onlyloop.in'].includes(url.origin)) throw new Error()
    const id=url.searchParams.get(kind==='story'?'s':'v') ?? (url.pathname==='/report' && url.searchParams.get('kind')===kind ? url.searchParams.get('id') : null)
    if(id && uuid.test(id)) return id
  } catch { /* validation below */ }
  throw new Error('Paste a valid Loop post link or post ID.')
}
function Shell({title, children}:{title:string; children:React.ReactNode}) {
  return <main className="mod-page"><header><a href="/" className="mod-brand">loop.</a><a href="/">Return to Loop</a></header><h1>{title}</h1>{children}</main>
}
export function ReportPage() {
  const [kind,setKind]=useState(params.get('kind')==='story'?'story':'video')
  const [target,setTarget]=useState(params.get('id')??params.get('v')??'')
  const [category,setCategory]=useState('nonconsensual')
  const [details,setDetails]=useState<Record<string,string|boolean>>({})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [receipt,setReceipt]=useState<{id:string;dueAt:string}|null>(null)
  function input(name:string,title:string,required=true,multiline=false,maxLength=1000,type='text') {
    return <label key={name}>{title}{!required?' (optional)':''}{multiline?<textarea required={required} maxLength={maxLength} value={String(details[name]??'')} onChange={e=>setDetails(d=>({...d,[name]:e.target.value}))}/>:<input required={required} type={type} maxLength={maxLength} value={String(details[name]??'')} onChange={e=>setDetails(d=>({...d,[name]:e.target.value}))}/>}</label>
  }
  function check(name:string,title:string) { return <label className="mod-check"><input type="checkbox" required checked={details[name]===true} onChange={e=>setDetails(d=>({...d,[name]:e.target.checked}))}/>{title}</label> }
  async function submit(e:FormEvent) {
    e.preventDefault();setBusy(true);setError('')
    try {
      // Public report works even when a saved sign-in session is expired.
      const response=await fetch(getApiBaseUrl()+'/v1/reports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,target:targetId(target,kind),category,details})})
      const result=await response.json()
      if(!response.ok) throw new Error(result.error??'Could not submit report.')
      setReceipt(result)
    } catch(e) {setError(errorText(e))} finally {setBusy(false)}
  }
  return <Shell title="Report a post">
    {receipt?<section className="mod-card" role="status"><h2>Report received</h2><p>Reference: <strong>{receipt.id}</strong></p><p>Review target: {new Date(receipt.dueAt).toLocaleString()}</p><p>Save your reference number. Our review targets do not guarantee a response at that exact time.</p><a href="/report">Submit another report</a></section>:
    <form className="mod-card" onSubmit={submit}>
      <p>You can report a safety or rights concern without signing in. Your report is private to the moderation team.</p>
      <label>Post type<select value={kind} onChange={e=>setKind(e.target.value)}><option value="video">Video</option><option value="story">Story</option></select></label>
      <label>Loop post URL or ID<input required value={target} onChange={e=>setTarget(e.target.value)} maxLength={500} placeholder="Paste the link to the post"/></label>
      <label>Reason<select value={category} onChange={e=>{setCategory(e.target.value);setDetails({})}}>{reportCategories.map(c=><option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></label>
      {category==='nonconsensual'&&<>{input('name','Your name',true,false,160)}{input('email','Your email',true,false,254,'email')}{input('person','Which person appears in the post?',true,true)}{input('consent','Explain the consent or authorization concern',true,true)}<p className="mod-alert">The reported post will be hidden while it is reviewed.</p></>}
      {category==='minor_safety'&&<>{input('ageConcern','Explain the stated age and why you suspect a minor',true,true)}{input('evidence','Evidence description or reference (no images)',false,true,2000)}<p className="mod-alert">The reported post will be hidden while it is reviewed.</p></>}
      {category==='copyright'&&<>{input('work','Describe the original work',true,true)}{input('ownership','Ownership or authorization basis',true,true)}{check('goodFaith','I have a good-faith belief that the use is unauthorized.')}{check('accurate','The information is accurate and I am authorized to make this claim.')}</>}
      {category==='reupload'&&<>{input('sourceUrl','Original source URL',true,false,1800,'url')}{input('evidence','Explain the original publication and supporting evidence (no images)',false,true,2000)}</>}
      {category==='spam'&&input('reason','Category and reason',true,true)}
      {input('description','Additional information',false,true,2000)}
      <p className="mod-muted">Please do not upload or redistribute intimate images or suspected child abuse material. Provide a description or safe reference instead.</p>
      {error&&<p role="alert" className="mod-error">{error}</p>}
      <button disabled={busy} type="submit">{busy?'Submitting…':'Submit report'}</button>
    </form>}
  </Shell>
}
type Case = {id:string;target_kind:string;target_id:string;category:string;details:Record<string,unknown>;created_at:string;due_at:string;status:string;resolution?:string}
type Post = {id:string;title?:string;media_type?:string;status?:string;moderation_state:string;created_at:string}
type Audit = {id:number;target_kind:string;target_id:string;action:string;reason:string;created_at:string}
type Notice = {id:string;target_kind:string;target_id:string;category:string;message:string;created_at:string}
function date(value:string) {return new Date(value).toLocaleString()}
function useAccess(admin:boolean) {
  const [access,setAccess]=useState<'loading'|'signin'|'allowed'|'denied'>('loading')
  useEffect(()=>{
    let active=true
    const client=supabase
    if(!client){queueMicrotask(()=>{if(active)setAccess('signin')});return}
    async function verify(signedIn:boolean) {
      if(!active)return
      if(!signedIn){setAccess('signin');return}
      if(!admin){setAccess('allowed');return}
      try {await apiFetch('/v1/admin/session');if(active)setAccess('allowed')}catch{if(active)setAccess('denied')}
    }
    void client.auth.getSession().then(({data})=>verify(Boolean(data.session)))
    const {data:{subscription}}=client.auth.onAuthStateChange((_,session)=>{setTimeout(()=>void verify(Boolean(session)),0)})
    return ()=>{active=false;subscription.unsubscribe()}
  },[admin])
  return access
}
export function AdminPage() {
  const access=useAccess(true)
  const [tab,setTab]=useState<'reports'|'posts'|'audit'>('reports')
  const [status,setStatus]=useState('open')
  const [kind,setKind]=useState('video')
  const [lookup,setLookup]=useState('')
  const [search,setSearch]=useState('')
  const [page,setPage]=useState(0)
  const [cases,setCases]=useState<Case[]>([])
  const [posts,setPosts]=useState<Post[]>([])
  const [audit,setAudit]=useState<Audit[]>([])
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const [revision,setRevision]=useState(0)
  const [now,setNow]=useState(()=>Date.now())
  const [action,setAction]=useState<{kind:string;target:string;action:string;caseId?:string}|null>(null)
  const [reason,setReason]=useState('')
  const [saving,setSaving]=useState(false)
  useEffect(()=>{
    if(access!=='allowed')return
    let active=true
    queueMicrotask(()=>{if(active){setError('');setLoading(true);setNow(Date.now())}})
    const query=new URLSearchParams({page:String(page),status,kind,...(search?{id:search}:{})})
    void apiFetch('/v1/admin/'+tab+'?'+query).then(result=>{
      if(!active)return
      if(tab==='reports')setCases(result as Case[])
      else if(tab==='posts')setPosts(result as Post[])
      else setAudit(result as Audit[])
    }).catch(e=>{if(active)setError(errorText(e))}).finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[access,tab,status,kind,search,page,revision])
  function start(kind:string,target:string,operation:string,caseId?:string) {setAction({kind,target,action:operation,caseId});setReason('');setError('')}
  async function apply(e:FormEvent) {
    e.preventDefault();if(!action)return;setSaving(true);setError('')
    try{await apiFetch('/v1/admin/actions',{method:'POST',body:JSON.stringify({...action,reason})});setAction(null);setRevision(n=>n+1)}
    catch(e){setError(errorText(e))}finally{setSaving(false)}
  }
  if(access!=='allowed')return <Shell title="Moderation panel"><section className="mod-card"><p>{access==='loading'?'Checking administrator access…':access==='signin'?'Sign in using your existing Loop account, then reopen this page.':'Administrator access is required. Sign in with the authorized account.'}</p>{access!=='loading'&&<a href="/">Go to Loop sign-in</a>}</section></Shell>
  const count=tab==='reports'?cases.length:tab==='posts'?posts.length:audit.length
  return <Shell title="Moderation panel">
    <nav className="mod-nav">{(['reports','posts','audit'] as const).map(t=><button key={t} aria-pressed={tab===t} onClick={()=>{setTab(t);setPage(0);setAction(null)}}>{t==='reports'?'Reports':t==='posts'?'All posts':'Audit log'}</button>)}<button onClick={()=>setRevision(n=>n+1)}>Refresh</button></nav>
    {tab==='reports'&&<label>Case status<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="open">Open (earliest deadline first)</option><option value="resolved">Resolved</option><option value="all">All</option></select></label>}
    {tab==='posts'&&<form className="mod-card" onSubmit={e=>{e.preventDefault();try{setSearch(lookup.trim()?targetId(lookup,kind):'');setPage(0);setError('')}catch(e){setError(errorText(e))}}}><label>Post type<select value={kind} onChange={e=>{setKind(e.target.value);setSearch('');setLookup('');setPage(0)}}><option value="video">Videos</option><option value="story">Stories</option></select></label><label>Find a post by link or ID<input value={lookup} onChange={e=>setLookup(e.target.value)}/></label><button>Find post</button><button type="button" onClick={()=>{setSearch('');setLookup('');setPage(0)}}>Show all</button></form>}
    {error&&<p className="mod-error" role="alert">{error}</p>}
    {action&&<form className="mod-card mod-action" onSubmit={apply}><h2>Confirm {action.action}</h2><p>{action.kind} · {action.target}</p><p>{action.action==='remove'?'Remove from public access while preserving the original and report records.':action.action==='restore'?'Only restore after reviewing consent, age and all other urgent concerns.':'This action is logged.'}</p><label>Review reason<textarea minLength={3} maxLength={1000} required value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={saving}>{saving?'Saving…':'Confirm'}</button><button type="button" disabled={saving} onClick={()=>setAction(null)}>Cancel</button></form>}
    {loading?<p role="status">Loading…</p>:<>
    {count===0&&<p>No records found.</p>}
    {tab==='reports'&&cases.map(c=><article key={c.id} className="mod-card"><div className="mod-row"><h2>{label(c.category)}</h2><strong className={c.status==='open'&&new Date(c.due_at).getTime()<now?'mod-error':''}>{c.status==='open'&&new Date(c.due_at).getTime()<now?'Overdue':c.status}</strong></div><p>Due: {date(c.due_at)} · Received: {date(c.created_at)}</p><p>Report {c.id} · {c.target_kind} {c.target_id}</p><dl>{Object.entries(c.details).map(([key,val])=><div key={key}><dt>{key}</dt><dd>{typeof val==='string'?val:String(val)}</dd></div>)}</dl>{c.resolution&&<p>Resolution: {c.resolution}</p>}{c.status==='open'&&<div className="mod-nav">{['hold','remove','resolve','restore'].map(a=><button key={a} onClick={()=>start(c.target_kind,c.target_id,a,c.id)}>{a}</button>)}</div>}</article>)}
    {tab==='posts'&&posts.map(p=><article className="mod-card" key={p.id}><h2>{p.title??p.media_type??'Story'}</h2><p>{p.id} · {p.status??'story'} · {p.moderation_state}</p><p>{date(p.created_at)}</p><div className="mod-nav">{['hold','remove','restore'].map(a=><button key={a} onClick={()=>start(kind,p.id,a)}>{a}</button>)}</div></article>)}
    {tab==='audit'&&audit.map(a=><article className="mod-card" key={a.id}><h2>{a.action}</h2><p>{a.target_kind} · {a.target_id} · {date(a.created_at)}</p><p>{a.reason}</p></article>)}
    <nav className="mod-nav"><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1}</span><button disabled={count<50} onClick={()=>setPage(p=>p+1)}>Next</button></nav></>}
  </Shell>
}
export function NoticePage() {
  const access=useAccess(false)
  const [notices,setNotices]=useState<Notice[]>([])
  const [error,setError]=useState('')
  useEffect(()=>{if(access==='allowed')void apiFetch('/v1/moderation/notices').then(r=>setNotices(r as Notice[])).catch(e=>setError(errorText(e)))},[access])
  return <Shell title="Notifications">{access!=='allowed'?<p>Sign in to see your notices.</p>:error?<p role="alert">{error}</p>:notices.length?notices.map(n=><article className="mod-card" key={n.id}><h2>{label(n.category)}</h2><p>{n.message}</p><p>{n.target_kind} · {n.target_id}</p><small>{date(n.created_at)}</small></article>):<p>No moderation notices.</p>}</Shell>
}
