-- Marks a live queue deferral without changing the actual processing start.
-- Nullable, additive, no data rewrite; existing access policies are unchanged.
alter table public.video_processing_jobs
  add column if not exists queue_heartbeat_at timestamptz;
comment on column public.video_processing_jobs.queue_heartbeat_at is
  'Most recent busy deferral or recovery enqueue reservation; not a processing start.';
