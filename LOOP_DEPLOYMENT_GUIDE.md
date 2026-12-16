# Loop deployment guide

No commands below have been run against production. Do not deploy or enable paid content until the checks here and in [LOOP_SECURITY_AUDIT.md](./LOOP_SECURITY_AUDIT.md) pass.

## 1. Review and reconcile Supabase migrations

Install the Supabase CLI on Windows (Scoop):

```powershell
scoop bucket add supabase https://github.com/supabase/scoop-bucket.git
scoop install supabase
supabase --version
```

Then authenticate and inspect history before applying anything:

```powershell
supabase login
supabase link --project-ref clrxgvadyrlasyibtpdo
supabase migration list --linked
```

Compare every remote version against `supabase/migrations/`. Review each pending SQL file and dependencies, confirm a current database backup, then preview and apply only if safe:

```powershell
supabase db push --dry-run
supabase db push
```

Never use `db reset`. After applying, verify tables, migration history, `pg_policies`, grants, profile trigger behavior, and PostgREST schema visibility. If CLI authentication is unavailable, perform the history/policy checks in Supabase Dashboard SQL Editor and apply only reviewed pending migrations; do not infer status from the local files.

## 2. Configure and deploy the Cloudflare API

Install Wrangler through `npx` (no repo dependency required):

```powershell
cd D:\Web\workers\api
npx wrangler@latest --version
```

Provision a **private** R2 bucket named `loop-media` and queue `loop-video-jobs`. Confirm the integer `RATE_LIMITER` namespace in `wrangler.toml` is unique within the Cloudflare account. Configure a custom Worker domain/route; the current config intentionally contains no invented production domains.

Set exact variables in the Cloudflare dashboard/Wrangler environment:

- `APP_ORIGINS`: comma-separated, exact app origins including scheme (no wildcards or paths)
- `API_ORIGIN`: exact Worker origin, used by the processor callback
- `PAYMENTS_ENABLED=false`

Set server-only secrets with `npx wrangler secret put`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `PLAYBACK_TOKEN_SECRET`, `PROCESSOR_SHARED_SECRET`, `FFMPEG_PROCESSOR_URL`, and (only after provider setup) Razorpay credentials. Use random 32+ character signing secrets. Never put secrets into frontend variables.

Local Worker:

```powershell
npx wrangler@latest dev --var APP_ORIGINS:http://localhost:5173 --var API_ORIGIN:http://127.0.0.1:8787
```

Set local server credentials in ignored `workers/api/.dev.vars`; do not commit that file. For deployment, review bindings/secrets and routes, then `npx wrangler@latest deploy` only with explicit production authorization.

## 3. Deploy the transcoder

The Dockerfile installs FFmpeg. Build and exercise it with legal test media before deployment:

```powershell
docker build -t loop-transcoder D:\Web\workers\transcoder
```

Provide the processor with `PROCESSOR_SHARED_SECRET`, `API_CALLBACK_ORIGIN`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `PORT`, and `MAX_CONCURRENT_JOBS`. Use a least-privilege R2 key. Verify 360p/480p/720p/1080p outputs only where source resolution permits, segment integrity, preview duration, and failure callbacks. Docker/FFmpeg are not installed in the current environment, so this remains unverified.

## 4. Optional Bunny CDN

Bunny is an optional signed-media delivery hostname, not a public R2 origin.

1. Create a Bunny Pull Zone whose origin is the deployed Loop API Worker origin. Never use the R2 public development URL or bucket as the origin.
2. Configure the Pull Zone to forward the full request path and query string unchanged, especially the `token` query parameter.
3. Disable caching for every `/v1/media/*` request, including playlists and segments. Do not strip query strings or apply a second token-auth mechanism that conflicts with Loop's HMAC token.
4. Set Worker variable `BUNNY_CDN_BASE_URL=https://<your-cdn-hostname>` (HTTPS origin only; no path, query, or credentials). The Worker then returns signed HLS URLs using that hostname.
5. Test the same URL from separate sessions, entitlement revocation, token expiry, and cache bypass. If the CDN cannot guarantee no shared caching, unset the variable and use direct Worker delivery.

This integration changes the hostname in signed playback URLs only. It does not create the Bunny zone or verify its settings.

## 5. Frontend and external providers

Build the frontend with `VITE_SUPABASE_URL`, the public anon/publishable `VITE_SUPABASE_ANON_KEY`, and `VITE_API_BASE_URL` set to the deployed Worker URL. These are public client configuration only; never use service-role or provider secrets in `VITE_` variables.

Configure Supabase OTP email templates/redirect URLs and test guest/authenticated flows. Razorpay webhooks should call `/v1/webhooks/razorpay`; keep payments disabled until capture, duplicate, refund, and exclusive-media tests pass. Creator payout onboarding/transfers are not implemented; do not make R2 public to substitute for them.
