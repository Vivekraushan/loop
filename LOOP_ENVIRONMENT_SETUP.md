# Loop environment setup

Never commit `.env.local`, `.dev.vars`, Worker secrets, R2 credentials, Supabase service-role keys, Razorpay secrets, or processor signing keys.

## Frontend `.env.local`

Copy `.env.example` and set:

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<public-anon-or-publishable-key>
VITE_API_BASE_URL=http://127.0.0.1:8787
```

For production builds, replace the API URL with the deployed Worker origin. The local workspace was updated to use the Wrangler development URL; this is not a production Worker configuration.

## Worker variables and secrets

Variables:

- `APP_ORIGINS`: exact comma-separated frontend origins, no wildcards
- `API_ORIGIN`: Worker origin for processor callbacks
- `PAYMENTS_ENABLED`: keep `false` until production gates pass

Worker secrets:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (Worker only)
- `PLAYBACK_TOKEN_SECRET` (random, at least 32 characters)
- `PROCESSOR_SHARED_SECRET` (random, at least 32 characters; same value in processor)
- `FFMPEG_PROCESSOR_URL`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (only after Razorpay test setup)

Bindings in `workers/api/wrangler.toml`: private R2 bucket `loop-media`, queue `loop-video-jobs`, and a region-local Cloudflare rate-limit binding. Verify the namespace ID is unique in the account. Configure the production custom domain/route and environment variables in the Cloudflare account; none is invented in source.

## Bunny CDN (optional protected-media delivery)

Set the Worker variable `BUNNY_CDN_BASE_URL` to the HTTPS CDN hostname only, for example `https://media.example.com` (no path, query, or credentials). Configure it in the Cloudflare Worker environment as a non-`VITE_` variable (or use `npx wrangler secret put BUNNY_CDN_BASE_URL` if you prefer secret storage). The Worker rewrites HLS manifests and returns signed media URLs on that hostname. The Bunny Pull Zone origin must point to the deployed Loop API Worker, preserving the full request path and query string.

**Security-critical Bunny settings:** disable caching for all `/v1/media/*` responses (including manifests and segments), forward the `token` query parameter unchanged, do not strip query strings, and do not enable token-auth rules that conflict with Loop's HMAC token. Never configure the R2 bucket as a public origin. Test that a token for one user cannot be reused after entitlement revocation and that cache hits cannot cross users. If these controls cannot be guaranteed, leave `BUNNY_CDN_BASE_URL` unset and use the Worker proxy directly.

Bunny is an optional delivery hostname in this implementation, not a substitute for Loop's Worker authorization. Poster requests remain on the Worker.

## Transcoder environment

The container requires `PROCESSOR_SHARED_SECRET`, `API_CALLBACK_ORIGIN`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`; optional `PORT` and `MAX_CONCURRENT_JOBS`. Grant the R2 key only the bucket permissions required for source read and processed output write/delete.

## Unavailable integration configuration

No production Worker URL/domain, Cloudflare account secrets, FFmpeg runtime, Bunny zone/domain, Razorpay test/live credentials, payout provider, or linked Supabase CLI session was available for verification. Bunny hostname routing is now supported in code, but the Bunny Pull Zone and cache isolation have not been configured or tested. Payout onboarding/transfers remain unimplemented.
