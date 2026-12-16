import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()

let urlIsValid = false

if (supabaseUrl) {
  try {
    const parsedUrl = new URL(supabaseUrl)
    urlIsValid =
      parsedUrl.protocol === 'https:' ||
      (parsedUrl.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsedUrl.hostname))
  } catch {
    urlIsValid = false
  }
}

export const supabaseConfigError = !supabaseUrl
  ? 'VITE_SUPABASE_URL is missing.'
  : !urlIsValid
    ? 'VITE_SUPABASE_URL must be a valid HTTPS Supabase project URL (HTTP is allowed for localhost).'
    : !supabaseAnonKey
      ? 'VITE_SUPABASE_ANON_KEY is missing.'
      : null

export const supabase =
  !supabaseConfigError && supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      })
    : null
