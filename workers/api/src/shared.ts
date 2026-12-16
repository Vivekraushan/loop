export interface R2Object {
  body: ReadableStream<Uint8Array> | null
  size?: number
  httpMetadata?: { contentType?: string; cacheControl?: string }
  etag?: string
}

export interface R2ObjectHead {
  size: number
  etag?: string
}

export interface UploadedPart {
  partNumber: number
  etag: string
  size?: number
}

export interface R2MultipartUpload {
  uploadId: string
  uploadPart(partNumber: number, body: ReadableStream<Uint8Array> | ArrayBuffer): Promise<UploadedPart>
  complete(parts: UploadedPart[]): Promise<void>
  abort(): Promise<void>
  listParts(): Promise<UploadedPart[]>
}

export interface R2Bucket {
  get(key: string): Promise<R2Object | null>
  head(key: string): Promise<R2ObjectHead | null>
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
  ): Promise<unknown>
  delete(key: string): Promise<void>
  createMultipartUpload(
    key: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<R2MultipartUpload>
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload
}

export interface QueueBinding {
  send(message: unknown): Promise<void>
}

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface QueueMessage {
  body: unknown
  ack(): void
  retry(options?: { delaySeconds?: number }): void
}

export interface QueueBatch {
  messages: QueueMessage[]
}

export interface Env {
  SUPABASE_URL?: string
  SUPABASE_ANON_KEY?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  PAYMENTS_ENABLED?: string
  APP_ORIGINS?: string
  API_ORIGIN?: string
  PLAYBACK_TOKEN_SECRET?: string
  PROCESSOR_SHARED_SECRET?: string
  FFMPEG_PROCESSOR_URL?: string
  BUNNY_CDN_BASE_URL?: string
  RAZORPAY_KEY_ID?: string
  RAZORPAY_KEY_SECRET?: string
  RAZORPAY_WEBHOOK_SECRET?: string
  RAZORPAYX_KEY_ID?: string
  RAZORPAYX_KEY_SECRET?: string
  MEDIA?: R2Bucket
  VIDEO_JOBS?: QueueBinding
  RATE_LIMITER?: RateLimitBinding
}

export function playbackDeliveryBaseUrl(requestUrl: string, configured?: string): URL {
  if (!configured?.trim()) return new URL(requestUrl)
  let cdn: URL
  try {
    cdn = new URL(configured.trim())
  } catch {
    throw new ApiError('Bunny CDN base URL is invalid.', 503, 'cdn_misconfigured')
  }
  if (
    cdn.protocol !== 'https:' ||
    cdn.username ||
    cdn.password ||
    cdn.search ||
    cdn.hash ||
    (cdn.pathname !== '/' && cdn.pathname !== '')
  ) {
    throw new ApiError('BUNNY_CDN_BASE_URL must be an HTTPS origin without a path or credentials.', 503, 'cdn_misconfigured')
  }
  return cdn
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(message: string, status = 400, code = 'request_failed') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface AuthUser {
  id: string
  email?: string
}

export function requiredEnv(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new ApiError(`${name} is not configured.`, 503, 'service_unavailable')
  return value.trim()
}

export function headersForCors(request: Request, env: Env): Headers {
  const headers = new Headers()
  headers.set('Vary', 'Origin')
  const origin = request.headers.get('Origin')
  if (origin && allowedOrigins(env).has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS')
    headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key, Range, If-Range, X-Loop-Processor-Signature, X-Razorpay-Signature, X-Razorpay-Event-Id')
    headers.set('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Length, Content-Range, ETag')
    headers.set('Access-Control-Max-Age', '600')
  }
  return headers
}

export function allowedOrigins(env: Env): Set<string> {
  const configured = env.APP_ORIGINS?.split(',').map((value) => value.trim()).filter(Boolean) ?? []
  const origins = new Set<string>()
  for (const value of configured) {
    try {
      const parsed = new URL(value)
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value) {
        origins.add(parsed.origin)
      }
    } catch {
      console.error('Ignoring an invalid configured app origin')
    }
  }
  return origins
}

export function jsonResponse(
  request: Request,
  env: Env,
  status: number,
  body: unknown,
  extraHeaders?: HeadersInit,
): Response {
  const headers = headersForCors(request, env)
  headers.set('Content-Type', 'application/json; charset=utf-8')
  headers.set('Cache-Control', 'no-store')
  if (extraHeaders) new Headers(extraHeaders).forEach((value, key) => headers.set(key, value))
  return new Response(JSON.stringify(body), { status, headers })
}

export async function requestJson(request: Request): Promise<Record<string, unknown>> {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    throw new ApiError('Request body must be valid JSON.')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError('Request body must be a JSON object.')
  }
  return value as Record<string, unknown>
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError('The service returned an invalid response.', 502, 'upstream_invalid_response')
  }
  return value as Record<string, unknown>
}

export function asRows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new ApiError('The service returned an invalid response.', 502, 'upstream_invalid_response')
  }
  return value.map(asRecord)
}

export function requiredString(
  value: unknown,
  label: string,
  maxLength = 500,
  minLength = 1,
): string {
  if (typeof value !== 'string') throw new ApiError(`${label} is required.`)
  const result = value.trim()
  if (result.length < minLength || result.length > maxLength) {
    throw new ApiError(`${label} must be between ${minLength} and ${maxLength} characters.`)
  }
  return result
}

export async function dbRequest(env: Env, resource: string, init: RequestInit = {}): Promise<unknown> {
  const baseUrl = requiredEnv(env.SUPABASE_URL, 'SUPABASE_URL').replace(/\/+$/, '')
  const serviceKey = requiredEnv(env.SUPABASE_SERVICE_ROLE_KEY, 'SUPABASE_SERVICE_ROLE_KEY')
  const headers = new Headers(init.headers)
  headers.set('apikey', serviceKey)
  headers.set('Authorization', `Bearer ${serviceKey}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${baseUrl}/rest/v1/${resource}`, { ...init, headers })
  const text = await response.text()
  if (!response.ok) {
    console.error('Supabase REST request failed', response.status)
    throw new ApiError('A database operation failed.', 502, 'database_error')
  }
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new ApiError('The database returned an invalid response.', 502, 'database_invalid_response')
  }
}

export async function authUser(request: Request, env: Env, optional = false): Promise<AuthUser | null> {
  const authorization = request.headers.get('Authorization')
  if (!authorization && optional) return null
  if (!authorization?.startsWith('Bearer ')) {
    throw new ApiError('Sign in is required.', 401, 'unauthorized')
  }
  const accessToken = authorization.slice(7).trim()
  if (!accessToken || accessToken.length > 8192) {
    throw new ApiError('Your sign-in session is invalid. Sign in again.', 401, 'unauthorized')
  }

  const url = requiredEnv(env.SUPABASE_URL, 'SUPABASE_URL').replace(/\/+$/, '')
  const anonKey = requiredEnv(env.SUPABASE_ANON_KEY, 'SUPABASE_ANON_KEY')
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) throw new ApiError('Your sign-in session expired. Sign in again.', 401, 'session_expired')
  const user = asRecord(await response.json())
  if (typeof user.id !== 'string') throw new ApiError('Your sign-in session is invalid.', 401, 'unauthorized')
  return { id: user.id, ...(typeof user.email === 'string' ? { email: user.email } : {}) }
}

export async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value))
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let mismatch = 0
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return mismatch === 0
}

export function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export function uuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}
