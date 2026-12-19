import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { spawnSync, execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/src/preview-edit.ts') && specifier === './preview-window.js') return nextResolve('./preview-window.ts', context)
    return nextResolve(specifier, context)
  },
})
const { parsePreviewEdit, generatePreviewEdit } = await import('../src/preview-edit.ts')
hook.deregister()
const id = 'd69afff2-15ef-4950-ba61-5ac0a60e76e9'
const owner = '8ab22a82-7447-4bde-92aa-eeb78e84f448'
const sourcePrefix = 'processed/' + owner + '/' + id + '/full'
const job = { jobId: owner, videoId: id, sourcePrefix, startSeconds: 5, durationSeconds: 5 }
test('preview edit job rejects arbitrary keys and invalid ranges', () => {
  assert.deepEqual(parsePreviewEdit(job), job)
  for (const bad of [{ sourcePrefix: sourcePrefix + '/../preview' }, { sourcePrefix: 'https://example.com' },
    { sourcePrefix: sourcePrefix.replace(id, owner) }, { durationSeconds: 16 }, { startSeconds: -1 },
    { startSeconds: 1799 }, { jobId: 'not-a-uuid' }]) {
    assert.throws(() => parsePreviewEdit({ ...job, ...bad }))
  }
})
const hasFfmpeg = ['ffmpeg','ffprobe'].every(tool => spawnSync(tool, ['-version'], { encoding: 'utf8' }).status === 0)
const run = async (cmd, args, timeout) => (await promisify(execFile)(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 })).stdout

test('actual FFmpeg extracts exact selected five-second range without reading other segments', { skip: !hasFfmpeg }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'loop-preview-test-'))
  try {
    // Four different colors, each four seconds long. The selected interval
    // should start with green and then transition to blue.
    await run('ffmpeg', ['-hide_banner','-loglevel','error','-y',
      ...['red','green','blue','yellow'].flatMap(color => ['-f','lavfi','-i','color=c=' + color + ':s=360x360:r=25:d=4']),
      '-filter_complex','[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]','-map','[v]',
      '-c:v','libx264','-threads','1','-g','100','-sc_threshold','0','-f','hls','-hls_time','4',
      '-hls_playlist_type','vod','-hls_flags','independent_segments','-hls_segment_filename',join(directory,'segment_%05d.ts'),
      join(directory,'index.m3u8')], 30_000)
    const requested = []
    const reader = async (key, limit) => {
      assert.ok(key.startsWith(sourcePrefix + '/360p/'))
      const name = key.split('/').at(-1)
      requested.push(name)
      const bytes = await readFile(join(directory,name))
      assert.ok(bytes.length <= limit)
      return bytes
    }
    const result = await generatePreviewEdit(job, reader, run)
    assert.deepEqual(requested, ['index.m3u8','segment_00001.ts','segment_00002.ts'])
    assert.ok(Math.abs(result.segments.reduce((n,s)=>n+s.duration,0)-5)<0.25)
    const out = join(directory,'edited.ts')
    await writeFile(out, Buffer.concat(result.segments.map(s => Buffer.from(s.data,'base64'))))
    const probe = Number((await run('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',out],10_000)).trim())
    assert.ok(Math.abs(probe-5)<0.25, 'actual duration '+probe)
    const { stdout } = await promisify(execFile)('ffmpeg',['-v','error','-i',out,'-frames:v','1','-vf','scale=1:1','-f','rawvideo','-pix_fmt','rgb24','-'],{encoding:'buffer'})
    assert.ok(stdout[1] > stdout[0] + 30 && stdout[1] > stdout[2] + 30, 'first frame should belong to green source segment')
  } finally { await rm(directory,{recursive:true,force:true}) }
})
