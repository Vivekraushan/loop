# Creator media editing — rollout checklist

Creators can seek an existing ready video, save the current frame as a thumbnail,
and select the start and duration (whole seconds, 1–15 seconds) of a public
preview. The explicit public-clip confirmation also applies to exclusive videos.
No original upload is needed. The current cap is intentionally small for the
existing single-slot transcoder and storage budget.

## Preview trust and resource boundaries

- Worker authenticates and verifies creator ownership, ready state and exact
  existing full HLS key before accepting any edit. Ranges are bounded by the
  recorded video duration; the retained HLS playlist is checked independently.
- The shared-secret authenticated Render endpoint reads only the overlapping
  segments of the existing private 360p rendition. It re-encodes the selected
  window to a low-bitrate independent HLS clip (450 kbps video, 64 kbps audio
  targets/caps); it shares the current transcoder concurrency limit and has
  bounded downloads, command timeout, and 2 MiB output limit.
- The processor returns bounded segment bytes, not a URL or an R2 key. The
  Worker validates identity, duration, packet structure and size, reconstructs
  the playlist using fixed filenames, then writes into a unique preview-edit
  directory. It changes only preview_key and preview_seconds using conditional
  compare-and-swap after all writes. Full video, default poster, source and
  original preview are untouched. Old custom previews are cleaned only after
  a successful pointer swap. Existing signed links are invalidated by their
  root check after the update; new playback uses the current preview.
- Existing full playback / purchase / revocation checks and payment flags are
  unchanged. No schema migration, new service, or paid plan is required.

## Verified locally

- Type-check API, frontend, and transcoder; build Vite production output.
- Actual FFmpeg integration fixture checks five-second clip from a known
  timestamp using only two overlapping HLS segments, checks duration with
  ffprobe and checks color of the opening frame.
- Worker tests check guest and other-owner denial, explicit confirmation,
  invalid ranges, processor authentication and busy/invalid results, write
  failure, compare-and-swap conflict, uncertain DB response, preservation of
  original media, and signed preview root isolation.
- Browser fixture: authenticated creator selected a range and confirmed;
  frontend sent the selected start/length to the API and reported success.
  Guest did not receive either editing control.

## Staging and deploy

1. Deploy the transcoder to staging, then the API Worker, then the frontend
   (the old processor does not have /preview-edit). Keep production settings
   and secrets unchanged.
2. Test with a disposable private staging video, including as creator and guest,
   then verify full playback, preview and poster before/after edits. Test
   concurrent edits, a processor-busy response, and a revoked purchase. Verify
   actual R2 object counts and Render CPU/memory/wall time.
3. The edit is request/response, not a durable job; keep the editor open until
   the response. On disconnect or ambiguous commit, reopen before retrying.
   A failure before publish leaves the old preview in place; if a DB response
   is ambiguous the new objects are intentionally retained. An interrupted
   Worker may also leave unpublished objects. Before rollout, establish a
   conservative orphan audit (only unreferenced custom version directories;
   never delete original/active media) and monitor edit traffic/cost.
4. Roll out together with reviewed playback optimization and other frontend
   changes; keep payments disabled pending the separate readiness review.
