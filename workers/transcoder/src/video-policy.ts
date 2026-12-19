import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Explicit, log-safe rejection reasons; ffprobe stderr and filenames are not
// emitted into logs or returned to clients.
export class VideoInspectionError extends Error {
  readonly reason: string
  constructor(reason: string) { super(reason); this.reason = reason }
}

export const MAX_INPUT_PIXELS = 3840 * 2160
export const MAX_INPUT_EDGE = 3840
// Leave over 100 MiB of headroom on the 512 MiB Render service.
export const MEDIA_RSS_BUDGET_BYTES = 400 * 1024 * 1024

export const MAX_VIDEO_BYTES = 500 * 1024 * 1024
export type VideoFormat = 'short' | 'long'

export function inspectProbe(value: unknown, format: VideoFormat) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new VideoInspectionError('invalid_probe_metadata')
  const probe = value as { format?: { duration?: unknown }; streams?: Array<Record<string, unknown>> }
  const stream = Array.isArray(probe.streams) ? probe.streams.find(s => s?.codec_type === 'video' && !(s.disposition as { attached_pic?: number } | undefined)?.attached_pic) : undefined
  if (!stream || typeof stream.width !== 'number' || typeof stream.height !== 'number') throw new VideoInspectionError('missing_video_stream')
  const { width, height } = stream
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2) throw new VideoInspectionError('invalid_video_dimensions')
  if (width > MAX_INPUT_EDGE || height > MAX_INPUT_EDGE || width * height > MAX_INPUT_PIXELS) throw new VideoInspectionError('video_dimensions_exceeded')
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

export function runCommand(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    // Explicit decoder/filter limits apply to probes, posters, HLS and preview edits.
    const limits = ['-max_alloc', String(64 * 1024 * 1024), '-threads', '1', '-max_pixels', String(MAX_INPUT_PIXELS),
      ...(command === 'ffmpeg' ? ['-filter_threads', '1', '-filter_complex_threads', '1'] : [])]
    const child = spawn(command, [...limits, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let timedOut = false
    let stdoutExceeded = false
    let memoryExceeded = false
    // Render runs Linux. Monitor the child and Node together; fail the single
    // job before they consume the full container allotment. This is a margin,
    // not a kernel-enforced memory limit (short allocation spikes can occur).
    const memoryTimer = setInterval(() => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
      try {
        const status = readFileSync(`/proc/${child.pid}/status`, 'utf8')
        const rssKiB = Number(/^VmRSS:\s+(\d+)\s+kB/m.exec(status)?.[1] ?? 0)
        if (rssKiB * 1024 + process.memoryUsage.rss() >= MEDIA_RSS_BUDGET_BYTES) {
          memoryExceeded = true
          child.kill('SIGKILL')
        }
      } catch { /* child exited or /proc is unavailable */ }
    }, 100)
    memoryTimer.unref()
    const timeout = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > 8 * 1024 * 1024) { stdoutExceeded = true; child.kill('SIGKILL') }
    })
    // Drain stderr without retaining filenames, media metadata or paths.
    child.stderr.resume()
    child.on('error', (error) => {
      clearTimeout(timeout)
      clearInterval(memoryTimer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timeout)
      clearInterval(memoryTimer)
      if (memoryExceeded) {
        reject(new VideoInspectionError(command === 'ffprobe' ? 'video_probe_memory_budget' : 'ffmpeg_memory_budget'))
      } else if (timedOut) {
        reject(new VideoInspectionError(command === 'ffprobe' ? 'video_probe_timeout' : 'ffmpeg_timeout'))
      } else if (stdoutExceeded) {
        reject(new VideoInspectionError(command === 'ffprobe' ? 'video_probe_output_limit' : 'ffmpeg_output_limit'))
      } else if (code !== 0) {
        reject(new VideoInspectionError(command === 'ffprobe' ? 'video_probe_failed' : 'ffmpeg_exit_nonzero'))
      } else {
        resolve(stdout)
      }
    })
  })
}

export function transcodeArguments(
  sourcePath: string,
  outputPath: string,
  width: number,
  height: number,
  bitrateKbps: number,
  duration?: number,
): string[] {
  return [
    '-hide_banner', '-nostdin', '-y',
    ...(duration === undefined ? [] : ['-t', String(duration)]),
    '-i', sourcePath,
    '-map', '0:V:0',
    '-map', '0:a:0?',
    '-sn', '-dn',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,
    '-c:v', 'libx264', '-threads', '1',
    '-preset', encodePreset(width, height),
    '-profile:v', 'main',
    '-crf', '22',
    '-maxrate', `${bitrateKbps}k`,
    '-bufsize', `${bitrateKbps * 2}k`,
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ac', '2',
    '-force_key_frames', 'expr:gte(t,n_forced*4)',
    '-f', 'hls',
    '-hls_time', '4',
    '-hls_playlist_type', 'vod',
    '-hls_flags', 'independent_segments',
    '-hls_segment_filename', join(outputPath, 'segment_%05d.ts'),
    join(outputPath, 'index.m3u8'),
  ]
}

