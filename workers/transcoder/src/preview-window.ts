// Build a bounded edit window from Loop's existing private HLS rendition.
// Only the trusted, unencrypted VOD playlist format produced by processor.ts is
// accepted. This module plans the bounded source read; it does not access R2 or publish output.
export type PreviewWindow = {
  segments: string[]
  playlist: string
  seekSeconds: number
  durationSeconds: number
}

export function planPreviewWindow(
  source: string,
  startSeconds: number,
  durationSeconds: number,
  maximumPreviewSeconds: number,
): PreviewWindow {
  if (!Number.isSafeInteger(startSeconds) || startSeconds < 0 ||
      !Number.isSafeInteger(durationSeconds) || durationSeconds < 1 ||
      !Number.isSafeInteger(maximumPreviewSeconds) || maximumPreviewSeconds < 1 ||
      maximumPreviewSeconds > 120 || durationSeconds > maximumPreviewSeconds ||
      source.length > 128 * 1024) throw new Error('Invalid preview window')
  const lines = source.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST' ||
      !lines.includes('#EXT-X-INDEPENDENT-SEGMENTS') ||
      !lines.includes('#EXT-X-PLAYLIST-TYPE:VOD')) throw new Error('Unsupported HLS source')
  const segments: Array<{ name: string; duration: number; start: number; index: number }> = []
  let pendingDuration: number | null = null
  let elapsed = 0
  for (const line of lines.slice(1, -1)) {
    if (/^#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|MEDIA-SEQUENCE:0|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS)$/.test(line)) {
      if (pendingDuration !== null || segments.length > 0) throw new Error('Unexpected HLS metadata')
      continue
    }
    const duration = /^#EXTINF:(\d+(?:\.\d+)?),$/.exec(line)
    if (duration) {
      if (pendingDuration !== null) throw new Error('Missing HLS segment')
      pendingDuration = Number(duration[1])
      if (!Number.isFinite(pendingDuration) || pendingDuration <= 0 || pendingDuration > 10) {
        throw new Error('Invalid HLS segment duration')
      }
      continue
    }
    const segment = /^segment_(\d{5})\.ts$/.exec(line)
    if (!segment || pendingDuration === null || Number(segment[1]) !== segments.length || segments.length >= 1000) {
      // No external URL, traversal, query, encryption, byte range, map or other
      // URI-bearing directive may reach ffmpeg or the R2 download step.
      throw new Error('Unsupported HLS segment')
    }
    segments.push({ name: line, duration: pendingDuration, start: elapsed, index: segments.length })
    elapsed += pendingDuration
    pendingDuration = null
  }
  if (pendingDuration !== null || !segments.length || elapsed > 1801 ||
      startSeconds + durationSeconds > elapsed + 0.000001) throw new Error('Preview exceeds source duration')
  const end = startSeconds + durationSeconds
  const window = segments.filter(segment => segment.start < end && segment.start + segment.duration > startSeconds)
  if (!window.length) throw new Error('Preview has no source segments')
  // Keep the original generated segment names, but include only the overlapping
  // window. New playlist media sequence matches the first selected source segment.
  const playlist = [
    '#EXTM3U', '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:' + Math.ceil(Math.max(...window.map(s => s.duration))),
    '#EXT-X-MEDIA-SEQUENCE:' + window[0].index,
    '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS',
    ...window.flatMap(s => ['#EXTINF:' + s.duration.toFixed(6) + ',', s.name]),
    '#EXT-X-ENDLIST', '',
  ].join('\n')
  return { segments: window.map(s => s.name), playlist,
    seekSeconds: Math.max(0, startSeconds - window[0].start), durationSeconds }
}

