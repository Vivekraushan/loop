// Explicit, log-safe rejection reasons; ffprobe stderr and filenames are not
// emitted into logs or returned to clients.
export class VideoInspectionError extends Error {
  readonly reason: string
  constructor(reason: string) { super(reason); this.reason = reason }
}

export const MAX_VIDEO_BYTES = 500 * 1024 * 1024
export type VideoFormat = 'short' | 'long'

export function inspectProbe(value: unknown, format: VideoFormat) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new VideoInspectionError('invalid_probe_metadata')
  const probe = value as { format?: { duration?: unknown }; streams?: Array<Record<string, unknown>> }
  const stream = Array.isArray(probe.streams) ? probe.streams.find(s => s?.codec_type === 'video' && !(s.disposition as { attached_pic?: number } | undefined)?.attached_pic) : undefined
  if (!stream || typeof stream.width !== 'number' || typeof stream.height !== 'number') throw new VideoInspectionError('missing_video_stream')
  const { width, height } = stream
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2) throw new VideoInspectionError('invalid_video_dimensions')
  if (width > 7680 || height > 7680 || width * height > 50_000_000) throw new VideoInspectionError('video_dimensions_exceeded')
  const duration = Number(probe.format?.duration)
  if (!Number.isFinite(duration) || duration < 1 || duration > (format === 'short' ? 120 : 1800)) throw new VideoInspectionError('video_duration_out_of_range')
  // Never advertise or publish a preview longer than the actual media.
  return { durationSeconds: Math.floor(duration), width, height }
}

export function renditionSize(width: number, height: number, resolution: number) {
  const maxLongEdge = Math.ceil(resolution * 16 / 9 / 2) * 2
  const scale = Math.min(1, resolution / Math.min(width, height), maxLongEdge / Math.max(width, height))
  return { width: Math.max(2, Math.floor(width * scale / 2) * 2), height: Math.max(2, Math.floor(height * scale / 2) * 2) }
}

export function renditionLadder(width: number, height: number) {
  // Always provide the lowest tier, at native dimensions when below 360p.
  // Keep its directory named 360p for legacy clients and retained-HLS editing;
  // the master playlist records the actual, never-upscaled dimensions.
  return [
    { resolution: 360, bitrateKbps: 800 },
    { resolution: 480, bitrateKbps: 1400 },
    { resolution: 720, bitrateKbps: 2800 },
    { resolution: 1080, bitrateKbps: 5000 },
  ].filter(r => r.resolution === 360 || Math.min(width, height) >= r.resolution)
}

/** Keep the same resolution and bitrate limits, but reduce CPU-intensive
 * encoder search at HD resolutions on the constrained transcoder. */
export function encodePreset(width: number, height: number): 'veryfast' | 'superfast' {
  return Math.max(width, height) >= 1280 ? 'superfast' : 'veryfast'
}
