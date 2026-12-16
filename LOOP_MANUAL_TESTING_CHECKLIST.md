# Loop manual testing checklist

Run against a non-production staging project/account first. Do not enable payments until all exclusive-media and provider checks pass.

## Automated checks

- [x] `npm run lint`
- [x] `npm run build` (large-chunk warning remains)
- [x] `npm run test:security` (6 unit tests)
- [x] Worker TypeScript check
- [x] Transcoder TypeScript build
- [x] `git diff --check` after final documentation changes

## Supabase / authentication

- [ ] Compare linked migration history; apply only reviewed pending migrations, with backup and no reset.
- [ ] Verify `profiles`, `videos`, policies, grants, RPC privileges, schema cache, and new-user profile trigger.
- [ ] Deliver and verify email OTP; test login, refresh persistence, logout, expiry, and profile retrieval/edit.
- [ ] As guest, browse public feed, comments/stories if publicly available, public videos, and exclusive previews.
- [ ] As guest, confirm likes/comments/follows/saves/uploads/story creation/profile edit/purchase APIs reject writes.

## Upload / processing / HLS

- [ ] Test R2 private bucket access and multipart create/part/list/resume/cancel/complete.
- [ ] Confirm mismatched ETags, missing parts, incorrect byte totals, oversized parts, and quota overflow fail.
- [ ] Run legal source media through FFmpeg/FFprobe; test source validation, duration, H.264/AAC, poster, playlist/segments, and failure callback.
- [ ] Verify 360p/480p/720p/1080p outputs only for sources that support those sizes.
- [ ] Test Chrome/Firefox/Safari desktop and Safari iOS/Chrome Android; test buffering, retries, seek, quality, speed, and a full 30-minute play.
- [ ] Verify expired uploads are cleaned and processing jobs do not remain stuck after processor/queue outages.

## Exclusive security / payments

- [ ] Before enabling: test full playlist **and every segment** as creator, purchaser, guest, unrelated signed-in user, and after entitlement revocation/refund.
- [ ] Confirm preview playlist duration and poster frame do not exceed preview policy.
- [ ] Confirm expired signed URLs fail and protected responses cannot be served from shared CDN/browser cache.
- [ ] In Razorpay test mode, exercise order creation, successful/failed/duplicate captures, replayed webhooks, duplicate purchase, self-purchase, partial/full refunds, ledger entries, and entitlement revocation.
- [ ] Keep `PAYMENTS_ENABLED=false` until these checks pass. No real payment success has been simulated.

## Creator / mobile / external services

- [ ] Test creator earnings for gross, fees, refunds, net and available/pending values against known ledger records.
- [ ] Payout onboarding/transfers are not implemented; verify the UI continues to state this rather than claim success.
- [ ] Test responsive layouts on actual narrow-screen devices and keyboard/screen-reader flows.
- [ ] Bunny CDN is not configured; test only after authenticated origin and non-cache rules for exclusive responses exist.
- [ ] Verify GitHub push only after a repository URL is explicitly supplied and remote history is inspected.
