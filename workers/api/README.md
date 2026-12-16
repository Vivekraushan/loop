# Loop API Worker

This Worker is the trusted boundary for private media, R2 multipart uploads, story images, and Razorpay verification. It uses only server-side bindings for the Supabase service-role key and provider secrets. Do not copy any of those values into `.env.local` or a `VITE_` variable.

## Provisioning

1. Create a private R2 bucket named `loop-media` and a queue named `loop-video-jobs`; configure the Worker bindings in `wrangler.toml`. The Worker uses Wrangler's supported `[[ratelimits]]` binding. Its integer namespace ID must be unique within your Cloudflare account; change `2612161603` only if that ID is already in use.
2. Deploy the migrations through the Supabase CLI after checking remote migration history.
3. Copy `dev.vars.example` to `.dev.vars` for local development and fill only the required local values. The example is a template; never commit `.dev.vars`.

Configure the Worker secrets:

   ```sh
   npx wrangler secret put SUPABASE_URL
   npx wrangler secret put SUPABASE_ANON_KEY
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   npx wrangler secret put PLAYBACK_TOKEN_SECRET
   npx wrangler secret put PROCESSOR_SHARED_SECRET
   npx wrangler secret put FFMPEG_PROCESSOR_URL
   npx wrangler secret put RAZORPAY_KEY_ID
   npx wrangler secret put RAZORPAY_KEY_SECRET
   npx wrangler secret put RAZORPAY_WEBHOOK_SECRET
   ```

   `PLAYBACK_TOKEN_SECRET` and `PROCESSOR_SHARED_SECRET` must be random values of at least 32 characters. Configure `APP_ORIGINS` as a comma-separated list of exact browser origins (scheme and host, no paths), `API_ORIGIN` as the deployed Worker origin, and (optionally) `BUNNY_CDN_BASE_URL` as an HTTPS CDN origin only. Do not use wildcard origins. Keep `PAYMENTS_ENABLED=false` until the security and provider tests in the completion report pass.
4. Configure Razorpay webhooks to call `/v1/webhooks/razorpay` and subscribe to `payment.captured` and `refund.processed`.
5. Deploy a separately secured FFmpeg processor that accepts the signed queue job, downloads the source from private R2, creates source-sized H.264/AAC HLS renditions (360p through 1080p where source quality permits) plus a bounded preview and poster, writes output under `processed/<creator-id>/<video-id>/`, then signs and posts its completion payload to the supplied callback URL. The processor checks playlist references and segment files before upload; the callback accepts only paths under that exact video prefix and checks required outputs before publishing.
6. Set `VITE_API_BASE_URL` to the Worker URL in the frontend build. For local development, run `npx wrangler@latest dev --var APP_ORIGINS:http://localhost:5173 --var API_ORIGIN:http://127.0.0.1:8787` and use `http://127.0.0.1:8787`.

The Worker currently supports JPEG, PNG, and WebP story images up to 10 MB. Video stories, processor deployment, creator payout-account onboarding, and scheduled cleanup for abandoned multipart uploads still require deployment work. Uploads are limited to three active jobs and 5 GB of reserved active upload data per user, with a 2 GB per-file maximum and 24-hour incomplete-upload expiry. Completion checks the R2 part ETags and sizes against the reserved byte count. Cloudflare's Rate Limiting API is approximate and region-local; use an account-wide strict limiter if the business requires hard global caps. Payout requests intentionally have no success-shaped stub until a verified payout destination and payout provider flow are configured.

Playback proxies R2 media through the Worker. Optional Bunny delivery is enabled by setting `BUNNY_CDN_BASE_URL` to an HTTPS CDN origin; the Bunny Pull Zone must use the deployed Worker as its origin, preserve the full query string (including `token`), and bypass caching for every `/v1/media/*` response. Do not expose R2 publicly. If Bunny cannot guarantee those settings, leave the variable unset. Poster delivery remains on the Worker.

## API and security notes

- Every upload and purchase route validates the Supabase user through Auth. R2 keys are generated server-side.
- HLS playlists are proxied and every relative playlist/segment URI is rewritten to a short-lived HMAC URL. Full exclusive playback rechecks the entitlement for each request; preview media uses a separate output key.
- Payment checkout signatures are checked server-side, and captured payment details are re-read from Razorpay before the database finalization RPC grants an entitlement. Webhooks are signature-checked and idempotent.
- `HEAD`/`GET` media responses preserve the R2 object as private; source uploads are deleted only after processing outputs are present and database publication succeeds.
- This source has not been deployed or tested against the live Supabase, Cloudflare, FFmpeg, or Razorpay accounts in this environment.

## Type-check

```sh
npx tsc --project workers/api/tsconfig.json
```
