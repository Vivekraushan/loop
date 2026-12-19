import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import { inspectProbe, renditionSize, renditionLadder, encodePreset, VideoInspectionError, MAX_VIDEO_BYTES } from './video-policy.js'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { generatePreviewEdit, parsePreviewEdit } from './preview-edit.js'

type VideoJob = {
  jobId: string
  attempt?: number
  videoId: string
  uploadId: string
  sourceKey: string
  outputPrefix: string
  callbackUrl: string
  metadata: {
    format: 'short' | 'long'
    durationSeconds: number
    previewSeconds: number
    visibility: 'public' | 'exclusive'
  }
}

type ProbeResult = {
  durationSeconds: number
  width: number
  height: number
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

const processorSecret = requiredEnv('PROCESSOR_SHARED_SECRET')
const callbackOrigin = new URL(requiredEnv('API_CALLBACK_ORIGIN')).origin
const accountId = requiredEnv('R2_ACCOUNT_ID')
const bucketName = requiredEnv('R2_BUCKET_NAME')
const s3 = new S3Client({
  region: 'auto',
  endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  forcePathStyle: true,
  credentials: {
    accessKeyId: requiredEnv('R2_ACCESS_KEY_ID'),
    secretAccessKey: requiredEnv('R2_SECRET_ACCESS_KEY'),
  },
})

const port = Number(process.env.PORT ?? 8080)
const concurrencyLimit = 1
const activeJobs = new Map<string, number | undefined>()

function hmac(value: string): string {
  return createHmac('sha256', processorSecret).update(value).digest('hex')
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'hex')
  const rightBytes = Buffer.from(right, 'hex')
  return leftBytes.length === rightBytes.length && leftBytes.length > 0 && timingSafeEqual(leftBytes, rightBytes)
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function parseJob(value: unknown): VideoJob {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid job')
  const row = value as Record<string, unknown>
  const metadataValue = row.metadata
  if (typeof metadataValue !== 'object' || metadataValue === null || Array.isArray(metadataValue)) {
    throw new Error('Invalid job metadata')
  }
  const metadata = metadataValue as Record<string, unknown>
  if (
    !isUuid(row.jobId) ||
    (row.attempt !== undefined && (typeof row.attempt !== 'number' || !Number.isSafeInteger(row.attempt) || row.attempt < 1)) ||
    !isUuid(row.videoId) ||
    !isUuid(row.uploadId) ||
    typeof row.sourceKey !== 'string' ||
    typeof row.outputPrefix !== 'string' ||
    typeof row.callbackUrl !== 'string' ||
    (metadata.format !== 'short' && metadata.format !== 'long') ||
    typeof metadata.durationSeconds !== 'number' ||
    typeof metadata.previewSeconds !== 'number' ||
    !Number.isSafeInteger(metadata.durationSeconds) || metadata.durationSeconds < 1 || metadata.durationSeconds > (metadata.format === 'short' ? 120 : 1800) ||
    !Number.isSafeInteger(metadata.previewSeconds) || metadata.previewSeconds < 1 || metadata.previewSeconds > Math.min(metadata.durationSeconds, 120) ||
    (metadata.visibility !== 'public' && metadata.visibility !== 'exclusive')
  ) {
    throw new Error('Invalid job fields')
  }

  const sourceParts = row.sourceKey.split('/')
  if (
    sourceParts.length !== 4 ||
    sourceParts[0] !== 'uploads' ||
    !isUuid(sourceParts[1]) ||
    sourceParts[2] !== row.videoId ||
    sourceParts[3] !== 'source' ||
    row.outputPrefix !== `processed/${sourceParts[1]}/${row.videoId}`
  ) {
    throw new Error('Invalid R2 key scope')
  }
  const callback = new URL(row.callbackUrl)
  if (
    callback.origin !== callbackOrigin ||
    callback.pathname !== `/v1/internal/jobs/${row.jobId}/complete`
  ) {
    throw new Error('Invalid callback URL')
  }
  return {
    jobId: row.jobId,
    attempt: typeof row.attempt === 'number' ? row.attempt : undefined,
    videoId: row.videoId,
    uploadId: row.uploadId,
    sourceKey: row.sourceKey,
    outputPrefix: row.outputPrefix,
    callbackUrl: callback.href,
    metadata: {
      format: metadata.format,
      durationSeconds: metadata.durationSeconds,
      previewSeconds: metadata.previewSeconds,
      visibility: metadata.visibility,
    },
  }
}

async function readRequestBody(request: IncomingMessage, maximumBytes: number): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += bytes.byteLength
    if (total > maximumBytes) throw new Error('Request body too large')
    chunks.push(bytes)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function respond(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

function runCommand(command: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let timedOut = false
    let stdoutExceeded = false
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
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timeout)
      if (timedOut) {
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

async function inspectVideo(sourcePath: string, format: VideoJob['metadata']['format']): Promise<ProbeResult> {
  let stdout: string
  try {
    stdout = await runCommand('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height:stream_disposition=attached_pic',
      '-of', 'json', sourcePath,
    ], 30_000)
  } catch (error: unknown) {
    const reason = error instanceof VideoInspectionError ? error.reason : error instanceof Error && 'code' in error && error.code === 'ENOENT' ? 'ffprobe_unavailable' : 'video_probe_failed'
    throw new VideoInspectionError(reason)
  }
  let parsed: unknown
  try { parsed = JSON.parse(stdout) } catch { throw new VideoInspectionError('invalid_probe_metadata') }
  return inspectProbe(parsed, format)
}

function transcodeArguments(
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
    '-c:v', 'libx264',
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

async function encode(
  sourcePath: string,
  outputPath: string,
  width: number,
  height: number,
  bitrateKbps: number,
  duration?: number,
): Promise<void> {
  await runCommand('ffmpeg', transcodeArguments(sourcePath, outputPath, width, height, bitrateKbps, duration), 30 * 60 * 1000)
}

async function verifyMediaPlaylist(playlistPath: string, maximumDurationSeconds?: number): Promise<void> {
  const content = await readFile(playlistPath, 'utf8')
  if (!content.startsWith('#EXTM3U') || !content.includes('#EXT-X-ENDLIST')) {
    throw new Error('Generated HLS playlist is invalid or incomplete')
  }
  const directory = resolve(playlistPath, '..')
  const segments = content.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
  if (segments.length === 0) throw new Error('Generated HLS playlist has no media segments')
  const durations = [...content.matchAll(/^#EXTINF:([0-9]+(?:\.[0-9]+)?)(?:,.*)?$/gm)]
    .map((match) => Number(match[1]))
  if (durations.length !== segments.length || durations.some((duration) => !Number.isFinite(duration) || duration <= 0)) {
    throw new Error('Generated HLS playlist has invalid segment durations')
  }
  const totalDuration = durations.reduce((total, duration) => total + duration, 0)
  if (maximumDurationSeconds !== undefined && totalDuration > maximumDurationSeconds + 0.25) {
    throw new Error('Generated preview exceeds its configured duration')
  }
  for (const segment of segments) {
    const segmentPath = resolve(directory, segment)
    const relativePath = relative(directory, segmentPath)
    if (relativePath.startsWith('..') || relativePath.includes(':')) throw new Error('Generated HLS segment path is invalid')
    if ((await stat(segmentPath)).size === 0) throw new Error('Generated HLS segment is empty')
  }
}

async function writeMasterPlaylist(
  directory: string,
  renditions: Array<{ resolution: number; width: number; height: number; bitrateKbps: number }>,
): Promise<void> {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS']
  for (const rendition of renditions) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${rendition.bitrateKbps * 1000 + 128000},RESOLUTION=${rendition.width}x${rendition.height}`,
      `${rendition.resolution}p/index.m3u8`,
    )
  }
  await writeFile(join(directory, 'master.m3u8'), `${lines.join('\n')}\n`, 'utf8')
}

async function verifyHlsMaster(directory: string): Promise<void> {
  const masterPath = join(directory, 'master.m3u8')
  const content = await readFile(masterPath, 'utf8')
  if (!content.startsWith('#EXTM3U')) throw new Error('Generated HLS master playlist is invalid')
  const variantPaths = content.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
  if (variantPaths.length === 0) throw new Error('Generated HLS master playlist has no variants')
  for (const variant of variantPaths) {
    const variantPath = resolve(directory, variant)
    const relativePath = relative(directory, variantPath)
    if (relativePath.startsWith('..') || relativePath.includes(':')) throw new Error('Generated HLS variant path is invalid')
    await verifyMediaPlaylist(variantPath)
  }
}

function contentTypeForFile(name: string): string {
  if (name.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl'
  if (name.endsWith('.ts')) return 'video/mp2t'
  if (name.endsWith('.jpg')) return 'image/jpeg'
  return 'application/octet-stream'
}

async function uploadDirectory(localDirectory: string, objectPrefix: string): Promise<void> {
  const entries = await readdir(localDirectory, { withFileTypes: true })
  for (const entry of entries) {
    const localPath = join(localDirectory, entry.name)
    if (entry.isDirectory()) {
      await uploadDirectory(localPath, `${objectPrefix}/${entry.name}`)
      continue
    }
    if (!entry.isFile()) continue
    const relativePath = relative(localDirectory, localPath).replace(/\\/g, '/')
    const key = `${objectPrefix}/${relativePath}`
    await s3.send(new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: createReadStream(localPath),
      ContentType: contentTypeForFile(entry.name),
      CacheControl: entry.name.endsWith('.m3u8') ? 'private, max-age=60' : 'private, max-age=31536000, immutable',
    }))
  }
}

async function postCallback(url: string, body: string): Promise<void> {
  const signature = hmac(body)
  let lastError: unknown
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Loop-Processor-Signature': signature },
        body,
        signal: AbortSignal.timeout(20_000),
      })
      if (response.ok) return
      lastError = new Error(`Callback returned ${response.status}`)
    } catch (error: unknown) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * (2 ** attempt), 15_000)))
  }
  throw lastError instanceof Error ? lastError : new Error('Callback delivery failed')
}

async function reportFailure(job: VideoJob, code: string): Promise<void> {
  const body = JSON.stringify({ jobId: job.jobId, attempt: job.attempt, videoId: job.videoId, status: 'failed', errorCode: code })
  await postCallback(job.callbackUrl, body)
}

async function processJob(job: VideoJob): Promise<void> {
  let temporaryDirectory = ''
  let stage = 'prepare'
  try {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'loop-transcode-'))
    const sourcePath = join(temporaryDirectory, 'source')
    stage = 'download-source'
    const response = await s3.send(new GetObjectCommand({ Bucket: bucketName, Key: job.sourceKey }))
    if (!response.Body || !('pipe' in response.Body)) throw new Error('Source object is not a readable stream')
    if (typeof response.ContentLength === 'number' && response.ContentLength > MAX_VIDEO_BYTES) {
      ;(response.Body as Readable).destroy()
      throw new VideoInspectionError('source_too_large')
    }
    // Object metadata can be absent; enforce the actual byte stream as well.
    let downloaded = 0
    const bounded = new Transform({ transform(chunk, _encoding, callback) {
      downloaded += chunk.length
      if (downloaded > MAX_VIDEO_BYTES) callback(new VideoInspectionError('source_too_large'))
      else callback(null, chunk)
    } })
    await pipeline(response.Body as Readable, bounded, createWriteStream(sourcePath))
    const sourceStats = await stat(sourcePath)
    if (sourceStats.size < 1 || sourceStats.size > MAX_VIDEO_BYTES) throw new VideoInspectionError('invalid_source_size')

    stage = 'inspect-video'
    const { durationSeconds, width, height } = await inspectVideo(sourcePath, job.metadata.format)
    const fullDirectory = join(temporaryDirectory, 'full')
    const previewDirectory = join(temporaryDirectory, 'preview')
    await Promise.all([mkdir(fullDirectory), mkdir(previewDirectory)])
    const ladders = renditionLadder(width, height)
    stage = 'encode-hls'
    const outputs = []
    for (const rendition of ladders) {
      const outputPath = join(fullDirectory, `${rendition.resolution}p`)
      const size = renditionSize(width, height, rendition.resolution)
      await mkdir(outputPath)
      const started = Date.now()
      console.info('Video rendition started', { jobId: job.jobId, resolution: rendition.resolution, durationSeconds, width: size.width, height: size.height, preset: encodePreset(size.width, size.height) })
      await encode(sourcePath, outputPath, size.width, size.height, rendition.bitrateKbps)
      console.info('Video rendition completed', { jobId: job.jobId, resolution: rendition.resolution, elapsedMs: Date.now() - started })
      outputs.push({ ...rendition, ...size })
    }
    await writeMasterPlaylist(fullDirectory, outputs)
    const previewSize = renditionSize(width, height, 360)
    await encode(
      sourcePath,
      previewDirectory,
      previewSize.width,
      previewSize.height,
      800,
      Math.min(job.metadata.previewSeconds, durationSeconds),
    )
    await Promise.all([
      verifyHlsMaster(fullDirectory),
      verifyMediaPlaylist(
        join(previewDirectory, 'index.m3u8'),
        Math.min(job.metadata.previewSeconds, durationSeconds),
      ),
    ])

    stage = 'poster'
    const posterPath = join(temporaryDirectory, 'poster.jpg')
    const posterTimestamp = Math.max(0, Math.min(3, durationSeconds / 3, job.metadata.previewSeconds / 2))
    await runCommand('ffmpeg', [
      '-hide_banner', '-nostdin', '-y',
      '-ss', String(posterTimestamp),
      '-i', sourcePath,
      '-map', '0:V:0', '-frames:v', '1',
      '-vf', "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-q:v', '3',
      posterPath,
    ], 60_000)
    if ((await stat(posterPath)).size === 0) throw new Error('Generated poster is empty')

    stage = 'upload-output'
    const fullKey = `${job.outputPrefix}/full`
    const previewKey = `${job.outputPrefix}/preview`
    await Promise.all([
      uploadDirectory(fullDirectory, fullKey),
      uploadDirectory(previewDirectory, previewKey),
      s3.send(new PutObjectCommand({
        Bucket: bucketName,
        Key: `${job.outputPrefix}/poster.jpg`,
        Body: createReadStream(posterPath),
        ContentType: 'image/jpeg',
        CacheControl: 'private, max-age=300',
      })),
    ])
    const completion = JSON.stringify({
      jobId: job.jobId,
      attempt: job.attempt,
      videoId: job.videoId,
      status: 'ready',
      hlsKey: `${fullKey}/master.m3u8`,
      previewKey: `${previewKey}/index.m3u8`,
      posterKey: `${job.outputPrefix}/poster.jpg`,
      durationSeconds,
    })
    stage = 'report-completion'
    await postCallback(job.callbackUrl, completion)
  } catch (error: unknown) {
    const details = error as { name?: unknown; code?: unknown; $metadata?: { httpStatusCode?: number } } | null
    const safeCode = (value: unknown) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) ? value : 'unknown'
    const reason = error instanceof VideoInspectionError ? error.reason : stage === 'inspect-video' ? 'video_inspection_failed' : 'transcode_failed'
    console.error('Video transcode failed', job.jobId, `stage=${stage}`, {
      name: safeCode(details?.name), code: safeCode(details?.code), reason,
      httpStatus: details?.$metadata?.httpStatusCode,
    })
    try {
      // A lost completion response is not a failed encode. A later failure
      // callback must never overwrite a successful publish.
      if (stage !== 'report-completion') await reportFailure(job, reason)
    } catch {
      console.error('Could not report video transcode failure', job.jobId)
    }
  } finally {
    if (temporaryDirectory) {
      try {
        await rm(temporaryDirectory, { recursive: true, force: true })
      } catch {
        console.error('Could not clean temporary video files')
      }
    }
    activeJobs.delete(job.jobId)
  }
}

async function readPreviewObject(key: string, maximumBytes: number, signal: AbortSignal): Promise<Buffer> {
  const object = await s3.send(new GetObjectCommand({ Bucket: bucketName, Key: key }), { abortSignal: signal })
  if (!object.Body || !('pipe' in object.Body)) throw new Error('Invalid preview source')
  const stream = object.Body as Readable
  if (typeof object.ContentLength === 'number' && object.ContentLength > maximumBytes) {
    stream.destroy()
    throw new Error('Preview source exceeds size limit')
  }
  const chunks: Buffer[] = []
  let size = 0
  const abort = () => stream.destroy(new Error('Preview download timed out'))
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (signal.aborted) throw new Error('Preview download timed out')
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += bytes.length
      if (size > maximumBytes) throw new Error('Preview source exceeds size limit')
      chunks.push(bytes)
    }
    return Buffer.concat(chunks)
  } finally {
    signal.removeEventListener('abort', abort)
    stream.destroy()
  }
}

const server = createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/health') {
    respond(response, 200, { status: 'ok', activeJobs: activeJobs.size })
    return
  }
  if (request.method !== 'POST' || (request.url !== '/process' && request.url !== '/preview-edit')) {
    respond(response, 404, { error: 'Not found.' })
    return
  }
  let rawBody: string
  try {
    rawBody = await readRequestBody(request, 32 * 1024)
  } catch {
    respond(response, 413, { error: 'Invalid request size.' })
    return
  }
  const supplied = request.headers['x-loop-processor-signature']
  const suppliedSignature = Array.isArray(supplied) ? supplied[0] : supplied
  if (typeof suppliedSignature !== 'string' || !constantTimeEqual(suppliedSignature, hmac(rawBody))) {
    respond(response, 401, { error: 'Unauthorized.' })
    return
  }

  if (request.url === '/preview-edit') {
    let edit
    try { edit = parsePreviewEdit(JSON.parse(rawBody) as unknown) }
    catch { respond(response, 400, { error: 'Invalid preview job.' }); return }
    // Share the existing transcoder capacity. Recheck after reading the body.
    if (activeJobs.size >= concurrencyLimit || activeJobs.has(edit.jobId)) {
      respond(response, 503, { error: 'Processor is busy.' })
      return
    }
    activeJobs.set(edit.jobId, -1)
    try {
      const result = await generatePreviewEdit(edit, readPreviewObject, runCommand)
      respond(response, 200, result)
    } catch {
      console.warn('Preview edit failed', edit.jobId)
      respond(response, 422, { error: 'Could not generate the selected preview.' })
    } finally {
      activeJobs.delete(edit.jobId)
    }
    return
  }

  let job: VideoJob
  try {
    job = parseJob(JSON.parse(rawBody) as unknown)
  } catch {
    respond(response, 400, { error: 'Invalid processing job.' })
    return
  }
  if (activeJobs.has(job.jobId) && activeJobs.get(job.jobId) === job.attempt) {
    respond(response, 202, { accepted: true, duplicate: true })
    return
  }
  if (activeJobs.size >= concurrencyLimit) {
    respond(response, 503, { error: 'Processor is busy.' })
    return
  }
  activeJobs.set(job.jobId, job.attempt)
  respond(response, 202, { accepted: true })
  void processJob(job)
})

server.listen(port, '0.0.0.0', () => {
  console.log(`Loop transcoder listening on ${port}`)
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const check = spawnSync(tool, ['-version'], { encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL' })
    console.log(check.error || check.status !== 0 ? `STARTUP CHECK FAILED: ${tool}` : `${tool} OK`)
  }
})

