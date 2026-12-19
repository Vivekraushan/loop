# P0 — upload processing reliability (19 December 2026)

## Evidence
- Production metadata: 2 ready uploads, 2 queued at six dispatch attempts, and 2 failed during inspect-video (declared durations 44 and 72 seconds). The old logs contain no specific rejection reason. Free-host cold starts are plausible, but not established as the cause of those failures.
- Production duration constraint already allows 1–120 seconds for short and 1–1800 seconds for long. Upload reservation constraint was still 2 GiB; no existing row exceeded the proposed 500 MiB limit.
- No production data, authentication, payment settings, existing media, or deployed services were modified.

## Implemented
- [x] Same 1-second minimum and format-specific upper bounds in frontend, API, database and actual FFmpeg metadata inspection. Low-resolution input produces a native-sized rendition without upscaling, capped at 1080p.
- [x] Exact 500 MiB (524,288,000 bytes) maximum, checked on client, reservation, multipart completion, R2 source and streaming download. Preview duration shrinks to fit.
- [x] Explicit log-safe inspection error codes; no raw ffprobe stderr or credentials logged. Startup diagnostics for both FFmpeg tools.
- [x] On-demand processor health check; busy processor does not use persisted dispatch attempts. Ten dispatch attempts with exponential queue backoff, bounded single processing concurrency, stale job recovery every 15 minutes only for actual pending jobs. No always-on keepalive.
- [x] Signed attempt-specific callbacks; compare-and-set dispatch and atomic DB finalization; confirm output manifests/poster exist before publishing. Source deletion only after verified ready commit. Failed sources retained, not automatically requeued.
- [x] Staging migration and privilege verification; local SQL fixtures verify status changes, stale attempt handling, constraint enforcement, replay and late failure isolation.
- [x] Frontend build, API and transcoder type checks, six original security tests, four new test cases including actual FFmpeg media generation/encoding. Lint has warnings but no errors.
- [ ] Reconcile staging migration history (connector-applied migration named p0_upload_pipeline; repo uses timestamped migration). The SQL supports reapplication.
- [ ] Integrate with existing Explore/playback, creator media editing, and payment test PRs. Review overlapping processor, API and frontend paths before merging.
- [ ] Verify an authenticated test upload completes in isolated staging, including actual R2 streaming, Render callback, playback, and queue recovery. Staging did not contain users/videos, so synthetic local tests are not a real end-to-end deployment test.
- [ ] Review 9 GiB aggregate storage guardrail separately (the individual file limit is not an aggregate storage limit).
- [ ] Combined rollout: verify production DB backup and no incompatible rows, apply reviewed migration, drain active jobs, deploy compatible Render processor, deploy Worker, deploy frontend. Monitor health, CORS, ready publication, and all existing playback/entitlement checks.
- [ ] Once the new pipeline is live, observe automatic recovery of the two stale queued jobs. Review retained sources/actual reason codes before selectively retrying the two failed inspection jobs. No deletion or reset of existing records.
- [ ] Reconcile any source cleanup left pending after a successful publication. Keep source on ambiguous finalization or failure rather than deleting potentially recoverable media.

Payments remain disabled; no changes to authentication or playback authorization. No paid infrastructure upgrade.
