import { useEffect, useState } from 'react'
import App from './App'
import { supabase } from './lib/supabase'

const key = 'loop:adult-declaration:v1'

function initialDeclaration(): boolean {
  try { return localStorage.getItem(key) === 'yes' } catch { return false }
}

export default function AgeGate() {
  const [allowed, setAllowed] = useState(initialDeclaration)
  const [declined, setDeclined] = useState(false)
  useEffect(() => {
    if (!allowed || !supabase) return
    const client = supabase
    const record = () => { void client.rpc('confirm_adult').then(({ error }) => { if (error) console.warn('Age declaration was not recorded.') }) }
    void client.auth.getSession().then(({ data }) => { if (data.session) record() })
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' && session) setTimeout(record, 0)
    })
    return () => subscription.unsubscribe()
  }, [allowed])
  if (allowed) return <App />
  return (
    <main className="age-gate">
      <section className="age-gate-card" aria-labelledby="age-gate-title">
        <strong className="age-gate-brand">loop.</strong>
        <h1 id="age-gate-title">{declined ? 'You must be 18 or older.' : 'Welcome to Loop.'}</h1>
        <p>{declined ? 'You cannot access Loop if you are under 18.' : 'Loop is for adults. Please confirm that you are at least 18 years old.'}</p>
        {!declined && <>
          <p className="age-gate-note">No ID, selfie or date of birth is required. This is a self-declaration, not identity verification.</p>
          <button className="button button-dark" type="button" onClick={() => {
            try { localStorage.setItem(key, 'yes') } catch { /* allow this session only */ }
            setAllowed(true)
          }}>I am 18 or older</button>
          <button className="button" type="button" onClick={() => setDeclined(true)}>I am under 18</button>
        </>}
        <a href="/report">Report a safety concern</a>
        {declined && <button className="button" type="button" onClick={() => window.location.replace('about:blank')}>Leave Loop</button>}
      </section>
    </main>
  )
}
