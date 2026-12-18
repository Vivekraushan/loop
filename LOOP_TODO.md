# Loop — implementation TODO

## Product constraints
- [x] Confirm free public browsing, public uploads, stories and messaging.
- [ ] Keep creator-selected exclusive pricing optional; do not enable payment processing until the existing production readiness and provider verification checklist passes. No creator upload fee.
- [ ] No paid infrastructure upgrades unless separately approved; preserve existing authentication, private R2, payment protections, quotas, and uploaded content.

## P0 — performance and Explore (current branch)
- [x] Audit live frontend, source and sample playback path (18 Dec 2026).
- [x] Build an original Loop discovery grid: 3 mobile columns, 3–4 desktop columns, search, filters, thumbnails, view counts and tap-to-watch.
- [x] Keep one preview active at a time; on Explore select one in four tiles and cap playback at eight seconds. Stop previews when out of view, hidden, or covered by another UI; wait for scroll to settle before starting.
- [x] Remove bulk thumbnail preloads, prioritize the first visible poster, lazy-load avatars and nonessential thumbnails.
- [x] Load messaging only when opened; fetch the preview manifest and HLS library concurrently on browsers that need HLS.js.
- [ ] Verify CI, authenticated/guest navigation, loading failures, mobile layout, preview handoff, and full playback on a staging/preview deployment before production.
- [ ] Measure before/after cold and warm loads, LCP, CLS, INP and preview start on desktop and mid-range mobile throttled to realistic 4G. Collect multiple samples; do not treat a single remote test as a user-device benchmark.
- [ ] Investigate API/DB round trips for each poster and HLS segment; avoid unnecessary entitlement lookups only where authorization invariants permit. Review cache design with signed tokens, current visibility/status and revocation checks; never cache private/full media publicly. Separate reviewed API PR.
- [ ] Evaluate a small low-bitrate preview rendition and efficient poster generation for new uploads. Preserve existing R2 objects and reprocess only with an explicit safe migration plan.
- [ ] Monitor R2 operation counts, Worker latency, Supabase query timings and errors after deploy.
- [ ] Evaluate server-ranked discovery with a stable pagination cursor; current Explore uses the existing feed ordering and search.
- [ ] Review actual preview view-count semantics (currently counted at playback initialization); avoid counting abandoned autoplay requests in a separately reviewed analytics change.

## P1 — deferred creator controls / monetization
- [ ] Creator-selected video thumbnail frame and preview range, including already uploaded videos, without re-uploading or deleting source/previous assets prematurely.
- [ ] Finish secure optional exclusive-content checkout verification, entitlements, refund/webhook tests and payout readiness; keep payments disabled until explicitly authorized after verification.
- [ ] Recheck storage caps and cost guardrails before growth. No new paid services committed.

## Baseline observations (18 Dec 2026)
A single remote HTTP sample (includes proxy/network overhead, not representative of an end user's location or browser timing) returned HTTP 200 throughout:
| Resource | Transfer time | Download size |
| --- | ---: | ---: |
| HTML | 5.96 s | 674 B |
| Initial JS (compressed) | 4.94 s | 158,190 B |
| CSS (compressed) | 4.96 s | 9,482 B |
| Poster | 6.94 s | 7,584 B |
| Signed preview initialization | 6.79 s | 508 B |
| Preview manifest | 8.51 s | 2,049 B |
| First preview segment | 6.13 s | 278,240 B |

Source review: the prior Explore route rendered the Home feed, four posters were eagerly preloaded, Chat was imported directly, and each media request queried the video record in Supabase. The signed initial preview request awaits a view-record write. Supabase performance advisory check returned no warning/critical issues in this sample; that is not a substitute for tracing the actual requests. Browser timing collection was unavailable; no precise Core Web Vitals score is asserted. Baseline media probes can register a small number of views through the existing endpoint.
