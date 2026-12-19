import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectProbe, renditionSize, renditionLadder, encodePreset, MAX_VIDEO_BYTES, MAX_INPUT_PIXELS, runCommand, transcodeArguments } from '../src/video-policy.ts'
const fixture = (duration,width,height) => ({format:{duration:String(duration)},streams:[{codec_type:'video',width,height}]})
test('video duration and resolution constraints use exact metadata, not the old arbitrary minimums',()=>{
  assert.equal(inspectProbe(fixture(1,160,90),'short').durationSeconds,1)
  assert.equal(inspectProbe(fixture(2.9,200,100),'long').durationSeconds,2)
  assert.equal(inspectProbe(fixture(120,1920,1080),'short').durationSeconds,120)
  assert.equal(inspectProbe(fixture(1800,1080,1920),'long').durationSeconds,1800)
  for(const [duration,format] of [[0.99,'short'],[120.01,'short'],[1800.01,'long'],['N/A','short']]) assert.throws(()=>inspectProbe(fixture(duration,160,90),format),/video_duration_out_of_range/)
  assert.throws(()=>inspectProbe(fixture(3,1,90),'short'),/invalid_video_dimensions/)
  assert.throws(()=>inspectProbe(fixture(3,9000,90),'short'),/video_dimensions_exceeded/)
  assert.throws(()=>inspectProbe({format:{duration:'10'},streams:[{codec_type:'audio'}]},'short'),/missing_video_stream/)
  assert.throws(()=>inspectProbe({format:{duration:'10'},streams:[{codec_type:'video',width:200,height:100,disposition:{attached_pic:1}}]},'short'),/missing_video_stream/)
  assert.equal(MAX_VIDEO_BYTES,524288000)
})
test('low-resolution native variant is available without enlargement; large and vertical clips stay within caps',()=>{
  assert.deepEqual(renditionLadder(160,90).map(r=>r.resolution),[360])
  assert.deepEqual(renditionSize(160,90,360),{width:160,height:90})
  assert.deepEqual(renditionSize(1080,1920,1080),{width:1080,height:1920})
  const wide = renditionSize(7680,1080,1080)
  assert.ok(wide.width<=1920&&wide.height<=1080)
  for(const [w,h] of [[161,91],[90,160],[360,361],[7680,1080],[1080,7680]]) {
    for(const r of renditionLadder(w,h)) {
      const out=renditionSize(w,h,r.resolution)
      assert.ok(out.width<=w&&out.height<=h&&out.width%2===0&&out.height%2===0)
    }
  }
})
test('real FFmpeg probes and encodes a 2-second 160×90 video with no upscale',()=>{
  const dir=mkdtempSync(join(tmpdir(),'loop-p0-fixture-'))
  try {
    const source=join(dir,'input.mp4'),output=join(dir,'index.m3u8')
    const ff=(args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{timeout:20000})
    ff(['-f','lavfi','-i','testsrc2=s=160x90:r=25:d=2','-c:v','libx264','-threads','1',source])
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height:stream_disposition=attached_pic','-of','json',source],{encoding:'utf8'}))
    const meta=inspectProbe(probe,'short');assert.equal(meta.durationSeconds,2)
    const size=renditionSize(meta.width,meta.height,360)
    ff(['-i',source,'-map','0:V:0','-vf',`scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,'-c:v','libx264','-threads','1','-f','hls','-hls_time','4','-hls_playlist_type','vod',output])
    const encoded=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=width,height','-of','json',output],{encoding:'utf8'}))
    assert.equal(encoded.streams[0].width,160);assert.equal(encoded.streams[0].height,90)
  }finally{rmSync(dir,{recursive:true,force:true})}
})

test('HD encoder uses the faster preset without changing dimensions or bitrate policy',()=>{
  assert.equal(encodePreset(640,360),'veryfast')
  assert.equal(encodePreset(1280,720),'superfast')
  assert.equal(encodePreset(1080,1920),'superfast')
  assert.deepEqual(renditionLadder(1920,1080).map(x=>x.resolution),[360,480,720,1080])
  assert.equal(renditionLadder(1920,1080).at(-1).bitrateKbps,5000)
})

test('input cap permits 4K landscape and portrait but rejects 8K and excess pixels', () => {
  assert.equal(MAX_INPUT_PIXELS, 8294400)
  assert.equal(inspectProbe(fixture(5,3840,2160),'short').width,3840)
  assert.equal(inspectProbe(fixture(5,2160,3840),'short').height,3840)
  assert.throws(()=>inspectProbe(fixture(5,7680,4320),'short'),/video_dimensions_exceeded/)
  assert.throws(()=>inspectProbe(fixture(5,3840,2400),'short'),/video_dimensions_exceeded/)
})

test('bounded production encoder generates valid portrait 1080p HLS and short preview', async () => {
  const dir=mkdtempSync(join(tmpdir(),'loop-memory-fixture-'))
  try {
    const source=join(dir,'input.mp4')
    execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=s=1080x1920:r=30:d=3','-c:v','libx264','-threads','1','-preset','ultrafast',source],{timeout:30000})
    await runCommand('ffmpeg',transcodeArguments(source,dir,1080,1920,5000),60000)
    const probe=JSON.parse(await runCommand('ffprobe',['-v','error','-show_entries','stream=width,height','-of','json',join(dir,'index.m3u8')],30000))
    assert.equal(probe.streams[0].width,1080)
    assert.equal(probe.streams[0].height,1920)
    await runCommand('ffmpeg',transcodeArguments(source,dir,360,640,800,1),60000)
    const preview=JSON.parse(await runCommand('ffprobe',['-v','error','-show_entries','format=duration:stream=width,height','-of','json',join(dir,'index.m3u8')],30000))
    assert.equal(preview.streams[0].width,360)
    assert.ok(Number(preview.format.duration)<=1.25)
  } finally {rmSync(dir,{recursive:true,force:true})}
})

test('bounded source decoder handles 4K input downscaled to 1080p', async () => {
  const dir=mkdtempSync(join(tmpdir(),'loop-memory-4k-'))
  try {
    const source=join(dir,'input.mp4')
    execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=s=3840x2160:r=15:d=1','-c:v','libx264','-threads','1','-preset','ultrafast',source],{timeout:30000})
    await runCommand('ffmpeg',transcodeArguments(source,dir,1920,1080,5000),60000)
    const probe=JSON.parse(await runCommand('ffprobe',['-v','error','-show_entries','stream=width,height','-of','json',join(dir,'index.m3u8')],30000))
    assert.equal(probe.streams[0].width,1920)
    assert.equal(probe.streams[0].height,1080)
  } finally {rmSync(dir,{recursive:true,force:true})}
})
