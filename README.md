# loop.

Loop is a React + TypeScript social-video MVP. It supports public browsing, private R2-backed HLS playback, Supabase OTP/profile/social features, resumable uploads, and a separate FFmpeg processing service. Production services have not been deployed or verified.

## Local setup

1. Copy `.env.example` to `.env.local`; set `VITE_SUPABASE_URL` and the public anon/publishable key. The API URL defaults to Wrangler's local `http://127.0.0.1:8787`.
2. Copy `workers/api/dev.vars.example` to `workers/api/.dev.vars` and fill the local Supabase server values and random signing secrets. Never commit `.dev.vars` or use secrets in `VITE_` variables.
3. Start the frontend with `npm ci` and `npm run dev`.
4. In `workers/api`, start Wrangler with:

   ```sh
   npx wrangler@latest dev --var APP_ORIGINS:http://localhost:5173 --var API_ORIGIN:http://127.0.0.1:8787
   ```

   Worker requests also require local server-side Supabase bindings. Keep local secrets in `.dev.vars`; never use a `VITE_` variable for a secret.

## Supabase

The configured project reference is `clrxgvadyrlasyibtpdo`. The Supabase CLI is not installed here and remote migration status is unknown. Do not apply migrations until the remote history is compared with all local SQL files. See [LOOP_DEPLOYMENT_GUIDE.md](./LOOP_DEPLOYMENT_GUIDE.md) for safe, non-resetting steps.

## Media and payments

- Uploads use server-generated R2 keys and multipart transfers; server-side quotas and completed object sizes are checked. The processor emits H.264/AAC HLS renditions, a bounded preview, and a poster.
- R2 playback is proxied through the Worker. Exclusive playback checks the current entitlement for each media request. Payment orders and verification are disabled by default (`PAYMENTS_ENABLED=false`) until production authorization and provider tests pass.
- Optional Bunny CDN hostname routing is supported through `BUNNY_CDN_BASE_URL`; configure the Worker as its private origin and bypass caching for all signed `/v1/media/*` requests. See [environment setup](./LOOP_ENVIRONMENT_SETUP.md). Creator payout onboarding/transfers remain unimplemented. Do not expose R2 objects publicly or enable paid content as a workaround.

See [LOOP_MVP_COMPLETION_REPORT.md](./LOOP_MVP_COMPLETION_REPORT.md), [LOOP_SECURITY_AUDIT.md](./LOOP_SECURITY_AUDIT.md), [LOOP_ENVIRONMENT_SETUP.md](./LOOP_ENVIRONMENT_SETUP.md), and [LOOP_MANUAL_TESTING_CHECKLIST.md](./LOOP_MANUAL_TESTING_CHECKLIST.md).

## Local validation

```sh
npm run lint
npm run build
npm run test:security
npx tsc --project workers/api/tsconfig.json --noEmit
npm --prefix workers/transcoder run build
git diff --check
```

The HLS demo is a local fixture; it does not verify deployed playback, R2, or browser/device compatibility.
