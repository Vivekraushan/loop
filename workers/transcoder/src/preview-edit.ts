import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { planPreviewWindow } from './preview-window.js'

export const MAX_EDIT_SECONDS = 15
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
export type PreviewEditJob = { jobId: string; videoId: string; sourcePrefix: string; startSeconds: number; durationSeconds: number }

export function parsePreviewEdit(input: unknown): PreviewEditJob {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid preview job')
  const row = input as Record<string, unknown>
  const uuid = new RegExp('^' + ID + '$', 'i')
  if (typeof row.jobId !== 'string' || !uuid.test(row.jobId) ||
      typeof row.videoId !== 'string' || !uuid.test(row.videoId) ||
      typeof row.sourcePrefix !== 'string' ||
      !new RegExp('^processed/' + ID + '/' + row.videoId + '/full$', 'i').test(row.sourcePrefix) ||
      typeof row.startSeconds !== 'number' || !Number.isSafeInteger(row.startSeconds) || row.startSeconds < 0 ||
      typeof row.durationSeconds !== 'number' || !Number.isSafeInteger(row.durationSeconds) ||
      row.durationSeconds < 1 || row.durationSeconds > MAX_EDIT_SECONDS ||
      row.startSeconds + row.durationSeconds > 1800) throw new Error('Invalid preview job')
  return { jobId: row.jobId, videoId: row.videoId, sourcePrefix: row.sourcePrefix,
    startSeconds: row.startSeconds, durationSeconds: row.durationSeconds }
}

type ReadObject = (key: string, maximumBytes: number, signal: AbortSignal) => Promise<Buffer>
type RunCommand = (command: string, args: string[], timeoutMs: number) => Promise<string>

// The only input is a bounded window of the existing private 360p rendition.
// No external media URL, upload source or R2 write permission is used here.
export async function generatePreviewEdit(job: PreviewEditJob, readObject: ReadObject, run: RunCommand) {
  const directory = await mkdtemp(join(tmpdir(), 'loop-preview-edit-'))
  try {
    const source = join(directory, 'source')
    const output = join(directory, 'output')
    await Promise.all([mkdir(source), mkdir(output)])
    const signal = AbortSignal.timeout(30_000)
    const prefix = job.sourcePrefix + '/360p/'
    const manifest = await readObject(prefix + 'index.m3u8', 128 * 1024, signal)
    const plan = planPreviewWindow(manifest.toString('utf8'), job.startSeconds, job.durationSeconds, MAX_EDIT_SECONDS)
    let total = 0
    for (const segment of plan.segments) {
      const bytes = await readObject(prefix + segment, 4 * 1024 * 1024, signal)
      total += bytes.length
      if (!bytes.length || total > 20 * 1024 * 1024) throw new Error('Source window exceeds limit')
      await writeFile(join(source, segment), bytes)
    }
    await writeFile(join(source, 'window.m3u8'), plan.playlist, 'utf8')
    await run('ffmpeg', [
      '-hide_banner', '-nostdin', '-y', '-protocol_whitelist', 'file',
      '-i', join(source, 'window.m3u8'), '-ss', String(plan.seekSeconds), '-t', String(job.durationSeconds),
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
      '-vf', "scale=w='min(640,iw)':h='min(640,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
      '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '1', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
      '-crf', '26', '-maxrate', '450k', '-bufsize', '900k', '-c:a', 'aac', '-b:a', '64k', '-ac', '2',
      '-force_key_frames', 'expr:gte(t,n_forced*4)', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod',
      '-hls_flags', 'independent_segments', '-hls_segment_filename', join(output, 'segment_%05d.ts'),
      join(output, 'index.m3u8'),
    ], 40_000)
    const playlist = await readFile(join(output, 'index.m3u8'), 'utf8')
    // Strictly validate generated playlist grammar and exact order with a small
    // tolerance for encoder frame rounding. Never return a reference to source.
    const rows = playlist.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (rows[0] !== '#EXTM3U' || rows.at(-1) !== '#EXT-X-ENDLIST' ||
        !rows.includes('#EXT-X-INDEPENDENT-SEGMENTS') || !rows.includes('#EXT-X-PLAYLIST-TYPE:VOD')) throw new Error('Invalid output')
    const segments: Array<{ duration: number; data: string }> = []
    let nextDuration: number | undefined
    let elapsed = 0
    let outputBytes = 0
    for (const row of rows.slice(1, -1)) {
      if (/^#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|MEDIA-SEQUENCE:0|PLAYLIST-TYPE:VOD|INDEPENDENT-SEGMENTS)$/.test(row) && !segments.length && nextDuration === undefined) continue
      const duration = /^#EXTINF:(\d+(?:\.\d+)?),$/.exec(row)
      if (duration && nextDuration === undefined) { nextDuration = Number(duration[1]); continue }
      if (nextDuration === undefined || nextDuration <= 0 || nextDuration > 5 ||
          row !== 'segment_' + String(segments.length).padStart(5, '0') + '.ts' || segments.length >= 5) throw new Error('Invalid output segment')
      const bytes = await readFile(join(output, row))
      outputBytes += bytes.length
      if (!bytes.length || outputBytes > MAX_OUTPUT_BYTES) throw new Error('Preview output exceeds size limit')
      segments.push({ duration: nextDuration, data: bytes.toString('base64') })
      elapsed += nextDuration
      nextDuration = undefined
    }
    if (nextDuration !== undefined || !segments.length || Math.abs(elapsed - job.durationSeconds) > 0.25) throw new Error('Invalid output duration')
    return { jobId: job.jobId, videoId: job.videoId, segments }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
