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
- [x] Validate Explore CI, simulated-feed mobile/desktop layout, filters, preview handoff and guest production playback (PR #10 deployed).
- [ ] Verify authenticated navigation and real-device playback across mobile browsers.
- [x] Collect three cold and warm samples per frontend version in a synthetic 4G mobile browser lab (results below).
- [ ] Benchmark real mobile networks, mid-range physical devices, desktop and interaction latency; collect INP with meaningful real interactions.
- [x] Implement and test non-blocking view-event recording and elimination of redundant entitlement queries (PR #11, not yet deployed). Current video lookup and live exclusive purchase checks remain on each asset request.
- [ ] Stage and deploy PR #11, then monitor production. Evaluate safe cache design separately without publicly caching private/full media or weakening revocation.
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

## Controlled mobile lab (18 Dec 2026)
Three cold and three warm navigations for each version, Chromium 390×844, 4× CPU throttle, simulated 1.6 Mbps download / 0.75 Mbps upload / 100 ms latency, identical 12 mocked feed records, deterministic API delays and real test HLS fixture. Baseline commit 0e14c957; Explore release 047caef6. Median seconds:

| Metric | Before cold | After cold | Before warm | After warm |
| --- | ---: | ---: | ---: | ---: |
| Feed ready | 2.013 | 2.012 | 0.859 | 0.774 |
| LCP | 2.108 | 2.116 | 0.828 | 0.740 |
| First visible preview playback (after navigation and scroll) | 5.628 | 6.463 | 5.740 | 6.450 |
| CLS (unitless) | 0.0006 | 0.0006 | 0 | 0 |

This is a synthetic local comparison, not real mobile data or a measurement of production Supabase/R2 latency. Cold feed and LCP are essentially unchanged; warm navigation modestly improves. Preview playback starts ~0.7–0.8 s later, consistent with scroll-settle delay plus request scheduling. The fixture has a large first segment; measure actual production segments and optimize startup without restoring unrestricted eager downloads. No INP claim from these runs. PR #11 was not part of this comparison.

Creator-media finding: the existing processor deletes the raw source after successful HLS generation. Existing-video editing must use the authorized processed HLS, never re-upload/delete source or regenerate full renditions unnecessarily. Design bounded, isolated preview-clip edits with new versioned paths and a conditional pointer swap; do not deploy before end-to-end storage and failure tests.
