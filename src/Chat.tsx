import { useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { supabase } from './lib/supabase'

type Conversation = { id: string; requester_id: string; recipient_id: string; status: string }
type Message = { id: string; sender_id: string; body: string; created_at: string }
type Profile = { id: string; username: string; display_name: string }

export default function Chat({ userId, recipient, sharedUrl, onClose }: { userId: string; recipient?: string; sharedUrl?: string; onClose: () => void }) {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [selected, setSelected] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [body, setBody] = useState(sharedUrl ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [unread, setUnread] = useState<Record<string, number>>({})
  const current = conversations.find(c => c.id === selected)
  const other = current ? (current.requester_id === userId ? current.recipient_id : current.requester_id) : ''
  function name(id: string) { const p = profiles.find(p => p.id === id); return p?.display_name || p?.username || 'Loop user' }

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    async function load() {
      if (!client) return
      const { data, error } = await client.from('chat_conversations').select('id,requester_id,recipient_id,status').order('created_at', { ascending: false }).limit(100)
      if (!active) return
      if (error) { setError('Could not load conversations.'); return }
      const rows = (data ?? []) as Conversation[]
      setConversations(rows)
      const counts = await client.rpc('chat_unread_counts')
      if (active && !counts.error) setUnread(Object.fromEntries((counts.data ?? []).map((row: { conversation_id: string; unread_count: number }) => [row.conversation_id, Number(row.unread_count)])))
      const ids = [...new Set(rows.flatMap(c => [c.requester_id,c.recipient_id]))]
      if (ids.length) {
        const result = await client.from('profiles').select('id,username,display_name').in('id',ids)
        if (active && !result.error) setProfiles((result.data ?? []) as Profile[])
      }
    }
    async function start() {
      if (recipient && client) {
        const result = await client.rpc('chat_start',{p_recipient:recipient})
        if (!active) return
        if (result.error) setError('Could not start conversation.')
        else setSelected(result.data as string)
      }
      await load()
    }
    void start()
    const channel = client.channel('chat-inbox-'+userId).on('postgres_changes',{event:'*',schema:'public',table:'chat_conversations'},()=>void load()).subscribe()
    const timer = window.setInterval(()=>void load(),15000)
    return () => { active=false; window.clearInterval(timer); void client.removeChannel(channel) }
  },[userId,recipient])

  useEffect(()=>{
    const client=supabase
    setMessages([])
    if (!client || !selected) return
    let active=true
    async function load(){
      if (!client) return
      const result=await client.from('chat_messages').select('id,sender_id,body,created_at').eq('conversation_id',selected).order('created_at',{ascending:false}).limit(100)
      if (!active) return
      if (result.error) setError('Could not load messages.')
      else {
        const rows = (result.data ?? []) as Message[]
        setMessages(rows.reverse())
        if (rows.length && document.visibilityState === 'visible') {
          const receipt = await client.from('chat_reads').upsert({conversation_id:selected,user_id:userId,read_at:rows[rows.length-1].created_at})
          if (active && !receipt.error) setUnread(previous=>({...previous,[selected]:0}))
        }
      }
    }
    void load()
    const channel=client.channel('chat-thread-'+selected).on('postgres_changes',{event:'INSERT',schema:'public',table:'chat_messages',filter:'conversation_id=eq.'+selected},()=>void load()).subscribe()
    const timer=window.setInterval(()=>void load(),5000)
    return ()=>{active=false;window.clearInterval(timer);void client.removeChannel(channel)}
  },[selected,userId])

  async function send(event: FormEvent){
    event.preventDefault()
    if (!supabase || busy || !body.trim() || !selected) return
    setBusy(true);setError('')
    try {
      const result=await supabase.rpc('chat_send',{p_conversation:selected,p_body:body.trim()})
      if(result.error) setError(result.error.message)
      else setBody('')
    } finally {setBusy(false)}
  }
  async function respond(accept:boolean){
    if(!supabase || busy) return
    setBusy(true)
    try {
      const result=await supabase.rpc('chat_respond',{p_conversation:selected,p_accept:accept})
      if(result.error) setError(result.error.message)
      else setConversations(rows=>rows.map(c=>c.id===selected?{...c,status:accept?'accepted':'declined'}:c))
    } finally {setBusy(false)}
  }
  async function report(messageId: string) {
    if (!supabase) return
    const reason = window.prompt('Why are you reporting this message?')
    if (!reason?.trim()) return
    const result = await supabase.from('chat_reports').insert({message_id:messageId,reporter_id:userId,reason:reason.trim().slice(0,500)})
    setError(result.error ? 'Could not submit report (it may already be reported).' : 'Report submitted.')
  }
  async function block(){
    if(!supabase || !other || busy || !window.confirm('Block this user from messaging you?')) return
    const result=await supabase.from('chat_blocks').insert({blocker_id:userId,blocked_id:other})
    if(result.error) setError('Could not block user.')
    else {setSelected('');setError('User blocked.')}
  }
  return <div className="overlay"><section className="auth-modal chat-modal" role="dialog" aria-modal="true" aria-label="Messages">
    <button className="modal-close" type="button" onClick={onClose} aria-label="Close messages"><X size={19}/></button>
    <h2>Messages</h2>
    {error && <p role="alert">{error}</p>}
    {!selected ? <div className="chat-list">{conversations.length===0 && <p>No conversations yet. Open a creator profile to message them.</p>}{conversations.map(c=><button className="button" key={c.id} onClick={()=>{setSelected(c.id);setError('')}}>{name(c.requester_id===userId?c.recipient_id:c.requester_id)} · {c.status}{unread[c.id] > 0 ? ' · '+unread[c.id]+' unread' : ''}</button>)}</div> : <>
      <button className="text-button" onClick={()=>setSelected('')}>Back to inbox</button>
      <h3>{name(other)}</h3>
      <button className="text-button" onClick={()=>void block()}>Block user</button>
      <div className="chat-thread" aria-live="polite">{messages.map(m=><div className={m.sender_id===userId?'chat-own':'chat-other'} key={m.id}>{/^https:\/\/onlyloop\.in\/\?v=[0-9a-f-]{36}$/i.test(m.body)?<a href={m.body}>Watch shared Loop video</a>:m.body}{m.sender_id!==userId && <button className="text-button" type="button" onClick={()=>void report(m.id)}>Report</button>}</div>)}</div>
      {current?.status==='pending' && current.recipient_id===userId && <div><button disabled={busy} onClick={()=>void respond(true)}>Accept</button> <button disabled={busy} onClick={()=>void respond(false)}>Decline</button></div>}
      {current && (current.status==='accepted'||(current.status==='pending'&&current.requester_id===userId&&messages.length===0)) && <form onSubmit={send}><textarea aria-label="Message" maxLength={2000} value={body} onChange={e=>setBody(e.target.value)}/><button className="button button-dark" disabled={busy||!body.trim()}>Send</button></form>}
      {current?.status==='declined' && <p>Request declined.</p>}
    </>}
  </section></div>
}
