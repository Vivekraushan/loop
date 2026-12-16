# Loop security audit

**Scope:** static review of current local SQL/Worker/frontend code. No production service was queried. This is not a live penetration or RLS test.

## Positive controls reviewed

- Browser configuration contains only Supabase URL/public anon key; service-role and provider secrets are Worker-side.
- Worker verifies Supabase access tokens with `/auth/v1/user` before protected actions.
- Upload keys are generated server-side; per-user quota is checked in Worker and atomically by the SQL RPC. Completion now checks R2 part ETags/sizes and final object size.
- R2 media is served through a Worker binding, not direct public URLs. Full exclusive media authorization rechecks the entitlement for each asset. Full-refund processing revokes entitlement; refunded users then fail the current check.
- HLS playlist references are rewritten to signed Worker URLs. Protected responses use `private, no-store`; preview and full assets use separate roots. The transcoder verifies playlists, segment files, and preview duration before callback publication.
- Client access to payment, entitlement, ledger, and payout writes is revoked in the migration; provider/database functions are service-role-only. RLS policies are user-scoped for reads.
- CORS allows only explicitly configured exact origins. Rate limiting uses Cloudflare's supported binding and is fail-closed when absent.
- `PAYMENTS_ENABLED=false` is the Wrangler default. Exclusive uploads, order creation, and verification fail closed unless explicitly enabled.

## Important residual risks / launch gates

1. **Paid-media authorization is not route-integration tested.** Five unit tests exercise the production access-policy helper, not a live Worker, R2, Supabase, HLS.js, or native-HLS request. Keep `PAYMENTS_ENABLED=false` until purchaser, guest, unrelated user, revoked/refunded user, preview-only, playlist, and segment tests run against a staging Worker.
2. **Signed playback URLs are bearer capabilities.** A purchaser can share a URL; it remains usable until its 10-minute expiry. The Worker rechecks the entitlement on full-media access, but does not bind the capability to the originating browser session. Decide whether this sharing window is acceptable before enabling paid content.
3. **Storage privacy is unverified remotely.** Confirm the R2 bucket has no public development URL/custom domain. Optional Bunny hostname routing is implemented, but the Pull Zone, Worker origin, query forwarding, cache bypass, and cross-user isolation must be configured and tested in the Bunny account before enabling it.
4. **RLS/grants are statically reviewed only.** Confirm the migration history, all policies/grants, SECURITY DEFINER function search paths/execute ACLs, profile trigger, and role-level reads/writes against the linked staging project.
5. **Webhook processing has not been tested with provider signatures.** Payment order, signature/provider recheck, idempotent finalization, refund ledger/revocation code exists but no Razorpay test credentials/webhook were available. Full refunds revoke access; partial refunds currently do not.
6. **Processor output validation has not run on real media.** FFmpeg, FFprobe, Docker, and processor credentials were unavailable. Verify generated codec, duration, playlists, segments, and callback state before publishing any real video.
7. Cloudflare's Rate Limiting API is approximate and region-local, not a strict global quota. Use a stronger global limiter if that is a business requirement.
8. Upload cleanup is demand-driven when an expired upload is accessed; a scheduled sweep for abandoned multipart sessions is not implemented.
9. Financial dashboard/payout state is not a complete reserve-and-transfer system. Payout onboarding and transfer processing are absent; never report a payout as completed.

## Automated local tests

`npm run test:security` covers guest public access, exclusive preview/full policy, purchaser/creator access, payment default-off, exact-origin CORS, multipart part/size validation, and Bunny HTTPS-origin validation. Run the suite in CI; passing unit tests do not establish end-to-end authorization or database isolation. These are unit tests and do not establish end-to-end authorization or database isolation.
