import test from 'node:test'
import assert from 'node:assert/strict'
import { planPreviewWindow } from '../src/preview-window.ts'
const fixture = '#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n#EXTINF:4.0,\nsegment_00000.ts\n#EXTINF:4.0,\nsegment_00001.ts\n#EXTINF:4.0,\nsegment_00002.ts\n#EXTINF:4.0,\nsegment_00003.ts\n#EXT-X-ENDLIST\n'
test('selects only overlapping source segments at creator-selected offset', () => {
  const plan = planPreviewWindow(fixture, 5, 5, 15)
  assert.deepEqual(plan.segments, ['segment_00001.ts', 'segment_00002.ts'])
  assert.equal(plan.seekSeconds, 1)
  assert.equal(plan.durationSeconds, 5)
  assert.match(plan.playlist, /#EXT-X-MEDIA-SEQUENCE:1/)
  assert.doesNotMatch(plan.playlist, /segment_00000|segment_00003/)
  assert.deepEqual(planPreviewWindow(fixture, 4, 4, 15).segments, ['segment_00001.ts'])
})
test('refuses paths, redirects, unexpected tags, unbounded and malformed edits', () => {
  for (const value of ['../segment_00000.ts','https://evil.test/segment.ts','segment_00000.ts?x=1','/etc/passwd','segment_00004.ts']) {
    assert.throws(() => planPreviewWindow(fixture.replace('segment_00000.ts', value), 0, 4, 15))
  }
  assert.throws(() => planPreviewWindow(fixture.replace('#EXTINF:4.0,','#EXT-X-KEY:METHOD=AES-128,URI="https://evil.test"\n#EXTINF:4.0,'), 0, 4, 15))
  assert.throws(() => planPreviewWindow(fixture.replace('#EXT-X-INDEPENDENT-SEGMENTS\n',''), 0, 4, 15))
  assert.throws(() => planPreviewWindow(fixture, 13, 4, 15))
  assert.throws(() => planPreviewWindow(fixture, 0, 16, 15))
  assert.throws(() => planPreviewWindow(fixture, -1, 4, 15))
  assert.throws(() => planPreviewWindow(fixture, 1.5, 4, 15))
  assert.throws(() => planPreviewWindow(fixture, 0, 4, 121))
})
