# Combined Loop release — 19 December 2026

Integrates #11 (playback startup), #12 (creator-selected thumbnail and preview from existing HLS), #13 (payment readiness tests only), and #14 (upload pipeline). Existing Explore layout and muted viewport autoplay were already on main. The shared Render job registry now tracks upload dispatch attempts and preview edits with a distinct sentinel; both use the same single slot. CI runs all 19 test cases, with real FFmpeg encoding and selected-range extraction. Local frontend build, API type check, transcoder build, and all tests passed.

## Deployment gate
- P0 standalone CI succeeded; combined CI must succeed.
- Supabase staging exists and P0 migration was applied/verified there, but the account has only the production Cloudflare frontend/API Workers and only the production Render transcoder. No isolated live Worker/processor is currently available for an authenticated cloud end-to-end test. Do not send staging jobs to production Render or R2.
- Establish isolated staging resources with separate R2 bucket/queue, callback origin, scoped credentials, and staging Supabase credentials. Keep payments disabled. Use only free resources unless explicitly authorized otherwise. Run a disposable test upload, playback, owner/guest thumbnail and preview checks, and queue retry/recovery. Local mocks and actual FFmpeg are not proof of the live cloud integration.
- When staging passes: verify DB backup and migration compatibility, drain in-flight work, apply migration in production, deploy compatible Render version before API Worker, then frontend. Verify production health, CORS, signed playback and recovery. Never rotate existing secrets or delete existing media to deploy.
- Monitor automatic recovery for the two previously queued jobs. Preserve failed sources and investigate precise new diagnostic codes before retrying failed jobs. No production change in this integration step.
- Review the aggregate 9 GiB storage limit and old unreferenced media cleanup separately; file cap is 500 MiB, not a total storage cap.
