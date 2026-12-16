import { supabase } from './supabase'

function apiBase(): string {
  const value = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '')
  if (!value) throw new Error('The secure API is not configured. Set VITE_API_BASE_URL and rebuild the app.')
  return value
}

async function decodeResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    if (!response.ok) throw new Error(`The API request failed (${response.status}).`)
    throw new Error('The API returned an invalid response.')
  }
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  requireAuthentication = true,
): Promise<unknown> {
  const base = apiBase()
  const client = supabase
  const sessionResult = await client?.auth.getSession()
  if (sessionResult?.error) throw new Error(`Could not check your sign-in session: ${sessionResult.error.message}`)
  let session = sessionResult?.data.session ?? null
  if (requireAuthentication && !session) throw new Error('Sign in to continue.')

  async function send(accessToken?: string): Promise<Response> {
    const headers = new Headers(init.headers)
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }
    return fetch(new URL(path.replace(/^\/+/, ''), `${base}/`).href, { ...init, headers })
  }

  let response = await send(session?.access_token)
  if (response.status === 401 && session && client) {
    const refreshed = await client.auth.refreshSession()
    if (refreshed.error) throw new Error(`Your sign-in expired. Sign in again. ${refreshed.error.message}`)
    session = refreshed.data.session
    if (session) response = await send(session.access_token)
  }

  const result = await decodeResponse(response)
  if (!response.ok) {
    const body = typeof result === 'object' && result !== null ? result : null
    const message = body && 'error' in body && typeof body.error === 'string'
      ? body.error
      : `The API request failed (${response.status}).`
    throw new Error(message)
  }
  return result
}

export function getApiBaseUrl(): string {
  return apiBase()
}

export async function loadRazorpayCheckout(): Promise<void> {
  if (window.Razorpay) return
  const existing = document.querySelector<HTMLScriptElement>('script[data-razorpay-checkout]')
  if (existing) {
    await new Promise<void>((resolve, reject) => {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('Could not load Razorpay Checkout.')), { once: true })
      if (window.Razorpay) resolve()
    })
    return
  }
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.dataset.razorpayCheckout = 'true'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Could not load Razorpay Checkout.'))
    document.head.appendChild(script)
  })
}
