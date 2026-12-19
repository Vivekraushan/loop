import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import {
  ArrowDown,
  ArrowRight,
  Bell,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clapperboard,
  Compass,
  Heart,
  House,
  LockKeyhole,
  LogOut,
  Menu,
  MessageCircle,
  MoreHorizontal,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  Settings,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { supabase, supabaseConfigError } from './lib/supabase'
import {
  addComment,
  deleteComment,
  compactCount,
  formatDuration,
  loadCreatorDashboard,
  loadMyVideos,
  type CreatorVideoItem,
  loadCreatorPayoutHistory,
  loadComments,
  loadFollowedCreatorIds,
  loadPublicFeed,
  loadPublicVideoById,
  loadPublicStories,
  loadPublicCreator,
  loadCreatorBadges,
  loadPublicCreatorVideos,
  setPinnedVideo,
  type CreatorBadge,
  loadWatchHistoryIds,
  recordStoryView,
  saveWatchHistory,
  setCreatorFollowed,
  setVideoLiked,
  setVideoSaved,
  type PublicVideo,
  type PublicStory,
  type PublicCreator,
  type CreatorDashboardStats,
  type CreatorPayout,
  type VideoComment,
} from './lib/social'
import { apiFetch, loadRazorpayCheckout } from './lib/api'
import './App.css'

const Chat = lazy(() => import('./Chat'))

type Video = {
  id: string
  creatorId?: string
  creator: string
  handle: string
  avatar: string
  title: string
  description: string
  thumbnail: string
  duration: string
  views: string
  likes: string
  likesCount?: number
  comments: number
  viewsCount?: number
  format: 'short' | 'long'
  tag: string
  videoUrl: string
  likedByMe?: boolean
  savedByMe?: boolean
  followedByMe?: boolean
  purchasedByMe?: boolean
  visibility?: 'public' | 'exclusive'
  priceMinor?: number | null
  previewSeconds?: number
  createdAt?: string
  isDemo?: boolean
  verified?: boolean
}

type Story = {
  name: string
  avatar: string
  image: string
  id?: string
  creatorId?: string
  mediaType?: 'image' | 'video'
  expiresAt?: string
  isOwn?: boolean
  isDemo?: boolean
  isNew?: boolean
}

type Profile = {
  id: string
  username: string
  display_name: string
  avatar_url: string | null
  bio: string
}

type AuthStatus = 'loading' | 'ready' | 'error' | 'unconfigured'
type ProfileStatus = 'idle' | 'loading' | 'ready' | 'missing' | 'error'
type AuthStep = 'email' | 'otp'
type ReportCategory = 'spam' | 'harassment' | 'copyright' | 'unsafe' | 'other' | 'nonconsensual' | 'minor_safety' | 'sexual_content'

const sampleHls = '/hls-demo/stream.m3u8'

const stories: Story[] = [
  {
    name: 'Your story',
    avatar: '',
    image: '',
  },
  {
    name: 'Mina',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=96&h=96&fit=crop&crop=faces',
    image: 'https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=900&h=1400&fit=crop',
    isNew: true,
  },
  {
    name: 'Theo',
    avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=96&h=96&fit=crop&crop=faces',
    image: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=900&h=1400&fit=crop',
    isNew: true,
  },
  {
    name: 'Naya',
    avatar: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=96&h=96&fit=crop&crop=faces',
    image: 'https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=900&h=1400&fit=crop',
  },
  {
    name: 'Jules',
    avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=96&h=96&fit=crop&crop=faces',
    image: 'https://images.unsplash.com/photo-1472214103451-9374bd1c798e?w=900&h=1400&fit=crop',
    isNew: true,
  },
  {
    name: 'Rae',
    avatar: 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=96&h=96&fit=crop&crop=faces',
    image: 'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=900&h=1400&fit=crop',
  },
  {
    name: 'Arlo',
    avatar: 'https://images.unsplash.com/photo-1504593811423-6dd665756598?w=96&h=96&fit=crop&crop=faces',
    image: 'https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=900&h=1400&fit=crop',
    isNew: true,
  },
]

const videos: Video[] = [
  {
    id: 'coastline',
    creator: 'Mina Park',
    handle: '@minapark',
    avatar: stories[1].avatar,
    title: 'Somewhere the road meets the sea',
    description: 'A slower kind of morning on the coast. Save this little place for later 🌊',
    thumbnail: 'https://images.unsplash.com/photo-1518837695005-2083093ee35b?w=1200&h=850&fit=crop',
    duration: '0:48',
    views: '24.8k',
    likes: '2.1k',
    comments: 84,
    format: 'short',
    tag: 'TRAVEL',
    videoUrl: sampleHls,
    verified: true,
  },
  {
    id: 'slow-living',
    creator: 'Theo James',
    handle: '@theojames',
    avatar: stories[2].avatar,
    title: 'A quiet Sunday in the mountains',
    description: 'No itinerary, no rush. Just a cabin, a camera and the first snow of the year.',
    thumbnail: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=1200&h=850&fit=crop',
    duration: '18:24',
    views: '86.2k',
    likes: '8.4k',
    comments: 231,
    format: 'long',
    tag: 'SLOW LIVING',
    videoUrl: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    verified: true,
  },
  {
    id: 'golden-hour',
    creator: 'Naya Flores',
    handle: '@nayaflores',
    avatar: stories[3].avatar,
    title: 'Chasing the last light',
    description: 'A few frames from a golden hour I wish I could replay.',
    thumbnail: 'https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=1200&h=850&fit=crop',
    duration: '1:12',
    views: '12.3k',
    likes: '986',
    comments: 47,
    format: 'short',
    tag: 'CINEMATOGRAPHY',
    videoUrl: sampleHls,
  },
  {
    id: 'little-things',
    creator: 'Jules Rivera',
    handle: '@julesmakes',
    avatar: stories[4].avatar,
    title: 'Making ordinary days feel like a film',
    description: 'A visual diary, little rituals, and everything in between.',
    thumbnail: 'https://images.unsplash.com/photo-1472214103451-9374bd1c798e?w=1200&h=850&fit=crop',
    duration: '12:06',
    views: '41.6k',
    likes: '3.7k',
    comments: 116,
    format: 'long',
    tag: 'CREATIVE LIFE',
    videoUrl: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  },
]

const navigation = [
  { label: 'For you', icon: House },
  { label: 'Explore', icon: Compass },
  { label: 'Following', icon: Heart, gated: true },
  { label: 'Saved', icon: Bookmark, gated: true },
  { label: 'History', icon: ArrowRight, gated: true },
]

function apiBaseUrl(): string {
  return import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') ?? ''
}

function toFeedVideo(video: PublicVideo): Video {
  const apiBase = apiBaseUrl()
  return {
    id: video.id,
    creatorId: video.creatorId,
    creator: video.creator,
    handle: video.handle,
    avatar: video.avatar,
    title: video.title,
    description: video.description,
    thumbnail: apiBase ? `${apiBase}/v1/videos/${video.id}/poster` : '',
    duration: formatDuration(video.durationSeconds),
    views: compactCount(video.views),
    viewsCount: video.views,
    likes: compactCount(video.likes),
    likesCount: video.likes,
    comments: video.comments,
    format: video.format,
    tag: video.category.toUpperCase(),
    videoUrl: apiBase ? `${apiBase}/v1/videos/${video.id}/playback` : '',
    likedByMe: video.likedByMe,
    savedByMe: video.savedByMe,
    followedByMe: video.followedByMe,
    purchasedByMe: video.purchasedByMe,
    visibility: video.visibility,
    priceMinor: video.priceMinor,
    previewSeconds: video.previewSeconds,
    createdAt: video.createdAt,
    isDemo: false,
  }
}

function responseRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The server returned an invalid response.')
  }
  return value as Record<string, unknown>
}

function toStoryItem(story: PublicStory): Story {
  return {
    id: story.id,
    creatorId: story.creatorId,
    name: story.displayName || story.username,
    avatar: story.avatarUrl,
    image: story.mediaUrl,
    mediaType: story.mediaType,
    expiresAt: story.expiresAt,
    isDemo: false,
    isNew: !story.viewerViewed,
  }
}

function formatPrice(priceMinor: number | null | undefined): string {
  if (typeof priceMinor !== 'number') return ''
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(priceMinor / 100)
}

function Avatar({ src, name, size = 'medium' }: { src: string; name: string; size?: 'small' | 'medium' | 'large' }) {
  return src ? (
    <img className={`avatar avatar-${size}`} src={src} alt={`${name}'s profile`} loading="lazy" decoding="async" />
  ) : (
    <span className={`avatar avatar-${size} avatar-placeholder`} aria-label={name}>
      <Plus size={18} />
    </span>
  )
}

let activeFeedPreview: HTMLVideoElement | null = null

function FeedPreview({ video, enabled, maxSeconds = 15 }: { video: Video; enabled: boolean; maxSeconds?: number }) {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || !enabled || video.isDemo || !video.videoUrl || !('IntersectionObserver' in window)) return
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
    if (connection?.saveData || connection?.effectiveType === '2g' || connection?.effectiveType === 'slow-2g' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let generation = 0
    let hls: import('hls.js').default | null = null
    let controller: AbortController | null = null
    let visible = false
    let playing = false
    let finished = false
    let disposed = false
    let startTimer: ReturnType<typeof setTimeout> | undefined
    let playbackTimer: ReturnType<typeof setTimeout> | undefined
    let startupTimer: ReturnType<typeof setTimeout> | undefined

    const stop = () => {
      clearTimeout(startTimer)
      startTimer = undefined
      // Unseen cards should not reset their video element or start any network work.
      if (!playing && !controller && !hls) return
      generation++
      if (activeFeedPreview === el) {
        activeFeedPreview = null
        queueMicrotask(() => document.dispatchEvent(new Event('loop-preview-available')))
      }
      clearTimeout(startupTimer)
      clearTimeout(playbackTimer)
      startupTimer = undefined
      playbackTimer = undefined
      playing = false
      controller?.abort()
      controller = null
      hls?.destroy()
      hls = null
      el.pause()
      el.removeAttribute('src')
      el.load()
      el.style.opacity = '0'
    }

    const finish = () => { finished = true; stop() }

    const start = async () => {
      if (disposed || playing || finished || !visible || document.hidden || activeFeedPreview) return
      activeFeedPreview = el
      playing = true
      const attempt = ++generation
      controller = new AbortController()
      startupTimer = setTimeout(() => { if (attempt === generation) finish() }, 15000)
      try {
        const native = Boolean(el.canPlayType('application/vnd.apple.mpegurl') || el.canPlayType('application/x-mpegURL'))
        // The signed preview response and the player module are independent.
        const [response, module] = await Promise.all([
          apiFetch(video.videoUrl + (video.videoUrl.includes('?') ? '&' : '?') + 'preview=1', { signal: controller.signal }, false),
          native ? Promise.resolve(null) : import('hls.js'),
        ])
        if (attempt !== generation || disposed) return
        const body = responseRecord(response)
        if (body.preview !== true || typeof body.manifestUrl !== 'string') throw new Error('Preview unavailable')
        const base = apiBaseUrl()
        if (!base) throw new Error('Preview service unavailable')
        const url = new URL(body.manifestUrl, base)
        if (url.origin !== new URL(base).origin) throw new Error('Invalid preview origin')
        if (native) {
          el.src = url.href
          await el.play()
        } else {
          const Hls = module?.default
          if (!Hls?.isSupported()) throw new Error('Preview unsupported')
          hls = new Hls({ maxBufferLength: 4, maxMaxBufferLength: 8 })
          hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal && attempt === generation) finish() })
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (attempt === generation) void el.play().catch(() => { if (attempt === generation) finish() })
          })
          hls.loadSource(url.href)
          hls.attachMedia(el)
        }
      } catch {
        if (attempt === generation) finish()
      }
    }

    const schedule = () => {
      if (disposed || playing || finished || !visible || document.hidden || activeFeedPreview || startTimer !== undefined) return
      // Let scrolling settle before downloading a preview.
      startTimer = setTimeout(() => { startTimer = undefined; void start() }, 500)
    }
    const observer = new IntersectionObserver(entries => {
      visible = (entries[0]?.intersectionRatio ?? 0) >= 0.7
      if (visible) schedule()
      else { finished = false; stop() }
    }, { threshold: [0, 0.7] })
    const visibility = () => { if (document.hidden) stop(); else schedule() }
    const onPlaying = () => {
      if (activeFeedPreview !== el) { stop(); return }
      clearTimeout(startupTimer)
      startupTimer = undefined
      if (playbackTimer === undefined) playbackTimer = setTimeout(finish, maxSeconds * 1000)
      el.style.opacity = '1'
    }
    const onTimeUpdate = () => { if (el.currentTime >= maxSeconds) finish() }

    observer.observe(el)
    document.addEventListener('visibilitychange', visibility)
    document.addEventListener('loop-preview-available', schedule)
    el.addEventListener('playing', onPlaying)
    el.addEventListener('loop-preview-stop', stop)
    el.addEventListener('ended', finish)
    el.addEventListener('timeupdate', onTimeUpdate)
    return () => {
      disposed = true
      observer.disconnect()
      document.removeEventListener('visibilitychange', visibility)
      document.removeEventListener('loop-preview-available', schedule)
      el.removeEventListener('playing', onPlaying)
      el.removeEventListener('loop-preview-stop', stop)
      el.removeEventListener('ended', finish)
      el.removeEventListener('timeupdate', onTimeUpdate)
      stop()
    }
  }, [video.id, video.videoUrl, video.isDemo, enabled, maxSeconds])

  return <video ref={ref} data-feed-preview="" muted playsInline preload="none" aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: 0, pointerEvents: 'none' }} />
}

function CreatorBadgeMark() {
  return <Check size={15} className="verified-check" role="img" aria-label="Loop badge" />
}

function badgeActive(until: string | null | undefined, now: number): boolean {
  return typeof until === 'string' && Date.parse(until) > now
}

function VideoPlayer({
  video,
  creatorBadged,
  onClose,
  onPurchase,
  purchasePending,
  purchased,
  signedIn,
  canEditPoster,
  onPosterUpdated,
  onPreviewUpdated,
  onWatchPosition,
}: {
  video: Video
  creatorBadged: boolean
  onClose: () => void
  onPurchase: (video: Video) => void
  purchasePending: boolean
  purchased: boolean
  signedIn: boolean
  canEditPoster: boolean
  onPosterUpdated: (videoId: string, version: string) => void
  onPreviewUpdated: (videoId: string, seconds: number) => void
  onWatchPosition: (positionSeconds: number, completed: boolean) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<import('hls.js').default | null>(null)
  const [playbackError, setPlaybackError] = useState('')
  const [isBuffering, setIsBuffering] = useState(false)
  const [previewPlayback, setPreviewPlayback] = useState(false)
  const [playbackAttempt, setPlaybackAttempt] = useState(0)
  const [qualityLevels, setQualityLevels] = useState<Array<{ index: number; height: number }>>([])
  const [selectedQuality, setSelectedQuality] = useState('auto')
  const [playbackSpeed, setPlaybackSpeed] = useState('1')
  const lastWatchUpdateRef = useRef(0)
  const [posterSaving, setPosterSaving] = useState(false)
  const [posterFeedback, setPosterFeedback] = useState('')
  const [posterError, setPosterError] = useState(false)
  const [mediaDuration, setMediaDuration] = useState(0)
  const [previewStart, setPreviewStart] = useState('0')
  const [previewLength, setPreviewLength] = useState(String(Math.min(15, Math.max(1, video.previewSeconds ?? 8))))
  const [previewConfirmed, setPreviewConfirmed] = useState(false)
  const [previewSaving, setPreviewSaving] = useState(false)
  const [previewFeedback, setPreviewFeedback] = useState('')
  const [previewError, setPreviewError] = useState(false)
  const start = Number(previewStart)
  const length = Number(previewLength)
  const validPreviewRange = previewStart !== '' && previewLength !== '' &&
    Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(length) &&
    length >= 1 && length <= 15 && start + length <= Math.floor(mediaDuration)

  useEffect(() => {
    const player = videoRef.current
    if (!player) return

    let disposed = false
    let mediaRecoveryAttempted = false
    let hls: import('hls.js').default | null = null
    hlsRef.current = null
    lastWatchUpdateRef.current = 0
    player.playbackRate = 1
    setPlaybackError('')
    setIsBuffering(false)
    setPreviewPlayback(false)
    setQualityLevels([])
    setSelectedQuality('auto')
    setPlaybackSpeed('1')

    function showPlaybackError(message: string) {
      if (!disposed) setPlaybackError(message)
    }

    function reportPlayError(error: unknown) {
      if (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)) {
        showPlaybackError('Automatic playback was stopped by the browser. Press play to continue.')
        return
      }
      showPlaybackError(
        error instanceof Error ? `Playback could not start: ${error.message}` : 'Playback could not start.',
      )
    }

    async function resolvePlaybackUrl(): Promise<{ url: string; preview: boolean }> {
      if (video.isDemo) return { url: video.videoUrl, preview: false }
      const apiBase = apiBaseUrl()
      if (!apiBase) throw new Error('The playback service is not configured.')
      const body = await apiFetch(video.videoUrl, { method: 'GET' }, false)
      const playback = responseRecord(body)
      if (typeof playback.manifestUrl !== 'string') {
        throw new Error('The playback service returned an invalid response.')
      }
      const apiOrigin = new URL(apiBase).origin
      const manifestUrl = new URL(playback.manifestUrl, apiBase)
      if (manifestUrl.origin !== apiOrigin || manifestUrl.protocol !== new URL(apiBase).protocol) {
        throw new Error('The playback service returned an unsafe manifest URL.')
      }
      return { url: manifestUrl.href, preview: playback.preview === true }
    }

    async function startPlayback(element: HTMLVideoElement, sourceUrl: string) {
      const path = sourceUrl.split(/[?#]/, 1)[0].toLowerCase()
      if (!path.endsWith('.m3u8')) {
        element.src = sourceUrl
        void element.play().catch(reportPlayError)
        return
      }

      const nativeHlsSupport =
        element.canPlayType('application/vnd.apple.mpegurl') ||
        element.canPlayType('application/x-mpegURL')
      if (nativeHlsSupport) {
        element.src = sourceUrl
        void element.play().catch(reportPlayError)
        return
      }

      const { default: Hls } = await import('hls.js')
      if (disposed) return
      if (!Hls.isSupported()) {
        showPlaybackError('This browser does not support HLS playback.')
        return
      }
      hls = new Hls()
      hlsRef.current = hls
      hls.loadSource(sourceUrl)
      hls.attachMedia(element)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const byHeight = new Map<number, { index: number; height: number; bitrate: number }>()
        hls?.levels.forEach((level, index) => {
          if (!Number.isFinite(level.height) || level.height <= 0) return
          const current = byHeight.get(level.height)
          if (!current || level.bitrate > current.bitrate) {
            byHeight.set(level.height, { index, height: level.height, bitrate: level.bitrate })
          }
        })
        setQualityLevels([...byHeight.values()].sort((left, right) => left.height - right.height))
        void element.play().catch(reportPlayError)
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.details === Hls.ErrorDetails.MANIFEST_INCOMPATIBLE_CODECS_ERROR) {
          showPlaybackError('This stream uses audio or video codecs that this browser cannot decode.')
          return
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          showPlaybackError('The video stream could not be reached. Check your connection and try again.')
          return
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveryAttempted) {
          mediaRecoveryAttempted = true
          hls?.recoverMediaError()
          return
        }
        showPlaybackError(`The video could not be played (${data.details}). Try again.`)
      })
    }

    player.removeAttribute('src')
    player.load()
    void resolvePlaybackUrl().then(({ url, preview }) => {
      setPreviewPlayback(preview)
      return startPlayback(player, url)
    }).catch((error: unknown) => {
      if (error instanceof Error) showPlaybackError(`Could not load the video player: ${error.message}`)
      else showPlaybackError('Could not load the video player.')
    })

    return () => {
      disposed = true
      hls?.destroy()
      hlsRef.current = null
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
  }, [video, playbackAttempt])

  async function saveCurrentPoster() {
    const player = videoRef.current
    if (!canEditPoster || previewPlayback || !player || posterSaving) return
    setPosterFeedback('')
    setPosterError(false)
    setPosterSaving(true)
    try {
      if (player.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || player.seeking ||
          !player.videoWidth || !player.videoHeight) throw new Error('Wait for the selected frame to finish loading.')
      player.pause()
      const scale = Math.min(1, 1280 / Math.max(player.videoWidth, player.videoHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(player.videoWidth * scale))
      canvas.height = Math.max(1, Math.floor(player.videoHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Frame capture is not available on this browser.')
      context.drawImage(player, 0, 0, canvas.width, canvas.height)
      const encode = (quality: number) => new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not capture this frame.')), 'image/jpeg', quality)
      })
      let jpeg = await encode(0.82)
      if (jpeg.size > 512 * 1024) jpeg = await encode(0.62)
      if (!jpeg.size || jpeg.size > 512 * 1024) throw new Error('The captured frame is too large. Try another frame.')
      const result = responseRecord(await apiFetch(`/v1/videos/${video.id}/poster`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: jpeg,
      }))
      if (typeof result.version !== 'string' || !/^[0-9a-f-]{36}$/i.test(result.version)) {
        throw new Error('The server returned an invalid thumbnail update.')
      }
      onPosterUpdated(video.id, result.version)
      setPosterFeedback('Thumbnail saved.')
    } catch (error: unknown) {
      setPosterError(true)
      setPosterFeedback(error instanceof Error ? error.message : 'Could not save thumbnail.')
    } finally {
      setPosterSaving(false)
    }
  }

  async function saveSelectedPreview() {
    if (!canEditPoster || previewPlayback || previewSaving || !validPreviewRange || !previewConfirmed || playbackError) return
    setPreviewSaving(true)
    setPreviewFeedback('')
    setPreviewError(false)
    try {
      videoRef.current?.pause()
      const result = responseRecord(await apiFetch(`/v1/videos/${video.id}/preview`, {
        method: 'PUT', body: JSON.stringify({ startSeconds: start, durationSeconds: length, confirmPublicPreview: true }),
      }))
      if (typeof result.version !== 'string' || !/^[0-9a-f-]{36}$/i.test(result.version) || result.previewSeconds !== length) {
        throw new Error('The server returned an invalid preview update.')
      }
      onPreviewUpdated(video.id, length)
      setPreviewFeedback('Preview published. It will play in the feed and Explore.')
      setPreviewConfirmed(false)
    } catch (error: unknown) {
      setPreviewError(true)
      setPreviewFeedback(error instanceof Error ? error.message : 'Could not save preview. Try again.')
    } finally {
      setPreviewSaving(false)
    }
  }

  function reportMediaElementError(error: MediaError | null) {
    if (error?.code === MediaError.MEDIA_ERR_NETWORK) {
      setPlaybackError('The video could not be downloaded. Check your connection and try again.')
    } else if (error?.code === MediaError.MEDIA_ERR_DECODE) {
      setPlaybackError('This browser could not decode the video stream.')
    } else if (error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
      setPlaybackError('This video format or codec is not supported by this browser.')
    } else {
      setPlaybackError('The video could not be loaded. Please try again.')
    }
  }

  return (
    <div className="overlay video-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <button className="modal-close video-close" type="button" onClick={onClose} aria-label="Close video">
        <X size={21} />
      </button>
      <div className="video-viewer">
        <video
          ref={videoRef}
          className="video-player"
          controls
          autoPlay
          muted
          playsInline
          poster={video.thumbnail}
          crossOrigin={canEditPoster ? 'anonymous' : undefined}
          onDurationChange={(event) => {
            const duration = event.currentTarget.duration
            setMediaDuration(Number.isFinite(duration) ? duration : 0)
          }}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={() => setIsBuffering(false)}
          onPlaying={() => {
            setPlaybackError('')
            setIsBuffering(false)
          }}
          onTimeUpdate={(event) => {
            const player = event.currentTarget
            if (player.currentTime > 0 && player.duration > 0 && player.currentTime - lastWatchUpdateRef.current >= 10) {
              lastWatchUpdateRef.current = player.currentTime
              onWatchPosition(player.currentTime, player.ended || player.currentTime >= player.duration - 1)
            }
          }}
          onPause={(event) => {
            const player = event.currentTarget
            if (player.currentTime > 0) onWatchPosition(player.currentTime, false)
          }}
          onEnded={(event) => onWatchPosition(event.currentTarget.duration || event.currentTarget.currentTime, true)}
          onError={(event) => reportMediaElementError(event.currentTarget.error)}
        >
          Your browser does not support video playback.
        </video>
        <div className="video-player-tools">
          {qualityLevels.length > 1 && (
            <label>
              Quality
              <select
                aria-label="Playback quality"
                value={selectedQuality}
                onChange={(event) => {
                  const value = event.target.value
                  setSelectedQuality(value)
                  if (hlsRef.current) hlsRef.current.currentLevel = value === 'auto' ? -1 : Number(value)
                }}
              >
                <option value="auto">Auto</option>
                {qualityLevels.map((level) => (
                  <option value={level.index} key={`${level.height}-${level.index}`}>{level.height}p</option>
                ))}
              </select>
            </label>
          )}
          <label>
            Speed
            <select
              aria-label="Playback speed"
              value={playbackSpeed}
              onChange={(event) => {
                const speed = Number(event.target.value)
                setPlaybackSpeed(event.target.value)
                if (videoRef.current && Number.isFinite(speed)) videoRef.current.playbackRate = speed
              }}
            >
              <option value="0.5">0.5×</option>
              <option value="0.75">0.75×</option>
              <option value="1">1×</option>
              <option value="1.25">1.25×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </select>
          </label>
        </div>
        {canEditPoster && !previewPlayback && (
          <div className="creator-poster-tools">
            <button type="button" className="button" onClick={() => void saveCurrentPoster()} disabled={posterSaving || Boolean(playbackError) || isBuffering}>
              {posterSaving ? 'Saving thumbnail…' : 'Use current frame as thumbnail'}
            </button>
            <span>Seek to the frame you want before saving.</span>
            {posterFeedback && <p role={posterError ? 'alert' : 'status'}>{posterFeedback}</p>}
          </div>
        )}
        {canEditPoster && !previewPlayback && (
          <section className="creator-preview-tools" aria-label="Edit public preview">
            <h3>Choose video preview</h3>
            <p>Publish a 1–15 second clip from this video. Anyone can watch this selected clip, including viewers who have not purchased exclusive content.</p>
            <div className="creator-preview-fields">
              <label>Start (seconds)
                <input type="number" min={0} max={Math.max(0, Math.floor(mediaDuration) - 1)} step={1}
                  value={previewStart} disabled={previewSaving}
                  onChange={event => { setPreviewStart(event.target.value); setPreviewConfirmed(false) }} />
              </label>
              <label>Length (seconds)
                <input type="number" min={1} max={15} step={1}
                  value={previewLength} disabled={previewSaving}
                  onChange={event => { setPreviewLength(event.target.value); setPreviewConfirmed(false) }} />
              </label>
              <button className="button" type="button" disabled={previewSaving || !mediaDuration || Boolean(playbackError)}
                onClick={() => {
                  const player = videoRef.current
                  if (!player) return
                  player.pause()
                  setPreviewStart(String(Math.floor(player.currentTime)))
                  setPreviewConfirmed(false)
                }}>Use current position</button>
            </div>
            {validPreviewRange ? <p>{formatDuration(start)} – {formatDuration(start + length)}</p> : <p>Choose a range inside your video.</p>}
            <label className="preview-confirm">
              <input type="checkbox" checked={previewConfirmed} disabled={previewSaving || !validPreviewRange}
                onChange={event => setPreviewConfirmed(event.target.checked)} /> I want this clip to be public.
            </label>
            <button className="button" type="button" disabled={previewSaving || !validPreviewRange || !previewConfirmed || Boolean(playbackError)}
              onClick={() => void saveSelectedPreview()}>{previewSaving ? 'Creating preview… keep this player open' : 'Publish selected preview'}</button>
            {previewFeedback && <p role={previewError ? 'alert' : 'status'}>{previewFeedback}</p>}
          </section>
        )}
        {isBuffering && !playbackError && (
          <div className="video-buffering" role="status"><span className="loading-spinner" /> Buffering…</div>
        )}
        {playbackError && (
          <div className="playback-error" role="alert">
            <span>{playbackError}</span>
            <button type="button" onClick={() => setPlaybackAttempt((attempt) => attempt + 1)}>
              Try again
            </button>
          </div>
        )}
        {previewPlayback && (
          <div className="preview-playback-notice">
            Preview only · unlock the full video for {formatPrice(video.priceMinor)}
          </div>
        )}
        <div className="video-caption">
          <div className="creator-line">
            <Avatar src={video.avatar} name={video.creator} />
            <div>
              <strong>{video.creator}{creatorBadged && <CreatorBadgeMark />}</strong>
              <span>{video.handle}</span>
            </div>
          </div>
          <h2>{video.title}</h2>
          <p>{video.description}</p>
          {video.visibility === 'exclusive' && !purchased && (
            <button
              className="button button-dark purchase-button"
              type="button"
              onClick={() => onPurchase(video)}
              disabled={purchasePending}
            >
              {purchasePending
                ? 'Opening secure checkout…'
                : `${signedIn ? 'Unlock full video' : 'Sign in to unlock'} · ${formatPrice(video.priceMinor)}`}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [authStatus, setAuthStatus] = useState<AuthStatus>(supabase ? 'loading' : 'unconfigured')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileStatus, setProfileStatus] = useState<ProfileStatus>('idle')
  const [profileError, setProfileError] = useState('')
  const [authOpen, setAuthOpen] = useState(false)
  const [authStep, setAuthStep] = useState<AuthStep>('email')
  const [authEmail, setAuthEmail] = useState('')
  const [authToken, setAuthToken] = useState('')
  const [authMessage, setAuthMessage] = useState('')
  const [authError, setAuthError] = useState(false)
  const [isSendingLink, setIsSendingLink] = useState(false)
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [isSavingProfile, setIsSavingProfile] = useState(false)
  const [search, setSearch] = useState('')
  const [serverSearch, setServerSearch] = useState('')
  const [activeNav, setActiveNav] = useState('For you')
  const [activeFilter, setActiveFilter] = useState('For you')
  const [activeCategory, setActiveCategory] = useState('')
  const [activeStory, setActiveStory] = useState<Story | null>(null)
  const [storyFeed, setStoryFeed] = useState<Story[]>(supabase ? [] : stories.slice(1).map((story) => ({ ...story, isDemo: true })))
  const [storyStatus, setStoryStatus] = useState<'loading' | 'ready' | 'error' | 'demo'>(supabase ? 'loading' : 'demo')
  const [storyImageError, setStoryImageError] = useState(false)
  const [activeVideo, setActiveVideo] = useState<Video | null>(null)
  const [shareTarget, setShareTarget] = useState<Video | null>(null)
  const [chat, setChat] = useState<{ recipient?: string; sharedUrl?: string } | null>(null)
  const [activeCommentsVideo, setActiveCommentsVideo] = useState<Video | null>(null)
  const [feedVideos, setFeedVideos] = useState<Video[]>(supabase ? [] : videos.map((video) => ({ ...video, isDemo: true })))
  const [feedStatus, setFeedStatus] = useState<'loading' | 'ready' | 'error' | 'demo'>(supabase ? 'loading' : 'demo')
  const [feedError, setFeedError] = useState('')
  const [feedReload, setFeedReload] = useState(0)
  const [feedHasMore, setFeedHasMore] = useState(false)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [pendingActions, setPendingActions] = useState<Record<string, string>>({})
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set())
  const [comments, setComments] = useState<VideoComment[]>([])
  const [commentsStatus, setCommentsStatus] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading')
  const [commentsError, setCommentsError] = useState('')
  const [commentDraft, setCommentDraft] = useState('')
  const [replyingTo, setReplyingTo] = useState<VideoComment | null>(null)
  const [isPostingComment, setIsPostingComment] = useState(false)
  const [deletingCommentId, setDeletingCommentId] = useState('')
  const [reportingVideo, setReportingVideo] = useState<Video | null>(null)
  const [reportCategory, setReportCategory] = useState<ReportCategory>('other')
  const [reportDetails, setReportDetails] = useState('')
  const [reportError, setReportError] = useState('')
  const [isSubmittingReport, setIsSubmittingReport] = useState(false)
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [storyUploadOpen, setStoryUploadOpen] = useState(false)
  const [uploadDeclaration, setUploadDeclaration] = useState(false)
  const [storyDeclaration, setStoryDeclaration] = useState(false)
  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null)
  const [selectedStoryFile, setSelectedStoryFile] = useState<File | null>(null)
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [uploadCategory, setUploadCategory] = useState('General')
  const [uploadFormat, setUploadFormat] = useState<'short' | 'long'>('short')
  const [uploadVisibility, setUploadVisibility] = useState<'public' | 'exclusive'>('public')
  const [uploadPrice, setUploadPrice] = useState('')
  const [uploadPreviewSeconds, setUploadPreviewSeconds] = useState('15')
  const [uploadDuration, setUploadDuration] = useState(0)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadMessage, setUploadMessage] = useState('')
  const [uploadMessageError, setUploadMessageError] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [uploadCanCancel, setUploadCanCancel] = useState(false)
  const [isCancellingUpload, setIsCancellingUpload] = useState(false)
  const [storyUploadError, setStoryUploadError] = useState('')
  const [isUploadingStory, setIsUploadingStory] = useState(false)
  const [purchasePendingId, setPurchasePendingId] = useState('')
  const [purchasedVideoIds, setPurchasedVideoIds] = useState<Set<string>>(new Set())
  const [toast, setToast] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [profileEditorOpen, setProfileEditorOpen] = useState(false)
  const [profileForm, setProfileForm] = useState({ username: '', display_name: '', avatar_url: '', bio: '' })
  const [profileFormError, setProfileFormError] = useState('')
  const [creatorDashboardOpen, setCreatorDashboardOpen] = useState(false)
  const [myVideosOpen, setMyVideosOpen] = useState(false)
  const [myVideos, setMyVideos] = useState<CreatorVideoItem[]>([])
  const [myVideosLoading, setMyVideosLoading] = useState(false)
  const [myVideosError, setMyVideosError] = useState('')
  const [myVideosHasMore, setMyVideosHasMore] = useState(false)
  const [removingVideoId, setRemovingVideoId] = useState('')
  const myVideosRequestRef = useRef(0)
  const [creatorDashboardStatus, setCreatorDashboardStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [creatorDashboardError, setCreatorDashboardError] = useState('')
  const [creatorDashboardStats, setCreatorDashboardStats] = useState<CreatorDashboardStats | null>(null)
  const [creatorPayouts, setCreatorPayouts] = useState<CreatorPayout[]>([])
  const [watchHistoryIds, setWatchHistoryIds] = useState<Set<string>>(new Set())
  const [publicCreator, setPublicCreator] = useState<PublicCreator | null>(null)
  const [publicCreatorStatus, setPublicCreatorStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [publicCreatorError, setPublicCreatorError] = useState('')
  const [creatorBadges, setCreatorBadges] = useState(new Map<string, CreatorBadge>())
  const [badgeNow, setBadgeNow] = useState(Date.now)
  const [profileVideos, setProfileVideos] = useState<Video[]>([])
  const [profilePinned, setProfilePinned] = useState<Video | null>(null)
  const [profileHasMore, setProfileHasMore] = useState(false)
  const [profileVideosLoading, setProfileVideosLoading] = useState(false)
  const [pinPending, setPinPending] = useState(false)
  const profileRequestRef = useRef(0)
  const badgeIds = useMemo(() => [...new Set([
    ...feedVideos.map(video => video.creatorId),
    activeVideo?.creatorId, publicCreator?.id,
  ].filter((id): id is string => Boolean(id)))].sort().join(','), [feedVideos, activeVideo?.creatorId, publicCreator?.id])
  useEffect(() => {
    const client = supabase
    if (!client || !badgeIds) return
    let disposed = false
    const refresh = async () => {
      try {
        const badges = await loadCreatorBadges(client, badgeIds.split(','))
        if (!disposed) setCreatorBadges(badges)
      } catch {
        // Badges are optional; do not keep potentially revoked badges if the lookup fails.
        if (!disposed) setCreatorBadges(new Map())
      }
    }
    void refresh()
    const timer = window.setInterval(() => { setBadgeNow(Date.now()); void refresh() }, 30_000)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [badgeIds])
  const isCreatorBadged = (video: Video) => video.isDemo ? video.verified === true : badgeActive(creatorBadges.get(video.creatorId ?? '')?.verifiedUntil, badgeNow)

  const sessionUserIdRef = useRef<string | null>(null)
  const serverSearchRef = useRef(serverSearch)
  const uploadAbortControllerRef = useRef<AbortController | null>(null)
  const activeUploadIdRef = useRef('')
  const uploadCancelRequestedRef = useRef(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const feedSentinelRef = useRef<HTMLDivElement>(null)
  const commentsRequestRef = useRef(0)

  const signedIn = Boolean(session?.user)
  const isExplore = activeNav === 'Explore'
  const previewEnabled = !(activeVideo || activeStory || activeCommentsVideo || authOpen || uploadModalOpen || storyUploadOpen || shareTarget || chat || reportingVideo || profileEditorOpen || creatorDashboardOpen || myVideosOpen || menuOpen || publicCreatorStatus !== 'idle')

  useEffect(() => {
    if (!activeStory) return
    const timeout = window.setTimeout(() => setActiveStory(null), 12_000)
    return () => window.clearTimeout(timeout)
  }, [activeStory])

  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = Date.now()
      setStoryFeed((current) => current.filter((story) => !story.expiresAt || Date.parse(story.expiresAt) > now))
      setActiveStory((current) => current && current.expiresAt && Date.parse(current.expiresAt) <= now ? null : current)
    }, 60_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!supabase) return

    let active = true
    function applySession(nextSession: Session | null) {
      if (!active) return
      const nextUserId = nextSession?.user.id ?? null
      const userChanged = sessionUserIdRef.current !== nextUserId
      sessionUserIdRef.current = nextUserId
      setSession(nextSession)
      setAuthStatus('ready')
      if (userChanged) {
        setProfile(null)
        setProfileError('')
        setProfileStatus(nextSession ? 'loading' : 'idle')
        setFeedStatus(supabase ? 'loading' : 'demo')
        setFeedError('')
        setStoryStatus(supabase ? 'loading' : 'demo')
        setCreatorDashboardOpen(false)
        myVideosRequestRef.current += 1
        setMyVideosOpen(false)
        setMyVideos([])
        setMyVideosLoading(false)
        setMyVideosError('')
        setMyVideosHasMore(false)
      }
      if (nextSession) setAuthOpen(false)
    }

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) {
        setAuthStatus('error')
        setToast(`Could not restore your session: ${error.message}`)
        return
      }
      applySession(data.session)
    }).catch((error: unknown) => {
      if (!active) return
      setAuthStatus('error')
      setToast(error instanceof Error ? `Could not restore your session: ${error.message}` : 'Could not restore your session.')
    })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      applySession(nextSession)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const userId = session?.user.id
    const client = supabase
    if (!client || !userId) return

    let active = true
    async function loadProfile(profileClient: NonNullable<typeof supabase>, profileUserId: string) {
      try {
        const { data, error } = await profileClient
          .from('profiles')
          .select('id, username, display_name, avatar_url, bio')
          .eq('id', profileUserId)
          .maybeSingle()
        if (!active) return
        if (error) {
          setProfileError(`Could not load your profile: ${error.message}`)
          setProfileStatus('error')
          return
        }
        if (!data) {
          setProfileError('Your profile was not found. Apply the existing Supabase migration and confirm its auth-user profile trigger is enabled.')
          setProfileStatus('missing')
          return
        }
        setProfile(data)
        setProfileStatus('ready')
      } catch (error: unknown) {
        if (!active) return
        setProfileError(error instanceof Error ? `Could not load your profile: ${error.message}` : 'Could not load your profile.')
        setProfileStatus('error')
      }
    }

    void loadProfile(client, userId)

    return () => {
      active = false
    }
  }, [session?.user.id])

  useEffect(() => {
    const client = supabase
    if (!client) return
    const feedClient: NonNullable<typeof client> = client

    let active = true

    async function refreshFeed() {
      setFeedStatus('loading')
      setFeedError('')
      setFeedVideos([])
      setFeedHasMore(false)
      try {
        const [loadedVideos, followed] = await Promise.all([
          loadPublicFeed(feedClient, undefined, serverSearch),
          session?.user.id ? loadFollowedCreatorIds(feedClient, session.user.id) : Promise.resolve(new Set<string>()),
        ])
        if (!active) return
        setFollowingIds(followed)
        setPurchasedVideoIds(new Set(loadedVideos.filter((video) => video.purchasedByMe).map((video) => video.id)))
        setFeedHasMore(loadedVideos.length === 24)
        setFeedVideos(loadedVideos.map((video) => toFeedVideo({
          ...video,
          followedByMe: followed.has(video.creatorId),
        })))
        setFeedStatus('ready')
      } catch (error: unknown) {
        if (!active) return
        setFeedError(error instanceof Error ? error.message : 'Could not load videos.')
        setFeedStatus('error')
      }
    }

    void refreshFeed()
    return () => {
      active = false
    }
  }, [session?.user.id, feedReload, serverSearch])

  useEffect(() => {
    const timeout = window.setTimeout(() => setServerSearch(search.trim()), 250)
    return () => window.clearTimeout(timeout)
  }, [search])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    void loadPublicStories(client, apiBaseUrl()).then((loadedStories: PublicStory[]) => {
      if (!active) return
      setStoryFeed(loadedStories.map(toStoryItem))
      setStoryStatus('ready')
    }).catch(() => {
      if (!active) return
      setStoryStatus('error')
    })
    return () => {
      active = false
    }
  }, [session?.user.id])

  useEffect(() => {
    const client = supabase
    const userId = session?.user.id
    if (!client || !userId) {
      setWatchHistoryIds(new Set())
      return
    }
    let active = true
    void loadWatchHistoryIds(client, userId).then((videoIds) => {
      if (active) setWatchHistoryIds(new Set(videoIds))
    }).catch((error: unknown) => {
      if (active) setToast(error instanceof Error ? error.message : 'Could not load watch history.')
    })
    return () => {
      active = false
    }
  }, [session?.user.id])

  useEffect(() => {
    serverSearchRef.current = serverSearch
  }, [serverSearch])

  useEffect(() => {
    if (!toast) return
    const timeout = window.setTimeout(() => setToast(''), 3800)
    return () => window.clearTimeout(timeout)
  }, [toast])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchInputRef.current?.focus()
      }
      if (event.key === 'Escape') {
        setAuthOpen(false)
        setActiveStory(null)
        setActiveVideo(null)
        setPublicCreatorStatus('idle')
        commentsRequestRef.current += 1
        setActiveCommentsVideo(null)
        setMenuOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const filteredVideos = useMemo(() => {
    const query = search.trim().toLowerCase()
    return feedVideos.filter((video) => {
      const matchesFilter =
        activeFilter === 'For you' ||
        (activeFilter === 'Short videos' && video.format === 'short') ||
        (activeFilter === 'Full length' && video.format === 'long')
      const matchesCategory = !activeCategory || video.tag.toLowerCase() === activeCategory.toLowerCase()
      const matchesNavigation =
        activeNav === 'Following'
          ? Boolean(video.creatorId && followingIds.has(video.creatorId))
          : activeNav === 'Saved'
            ? Boolean(video.savedByMe)
            : activeNav === 'History'
              ? watchHistoryIds.has(video.id)
              : true
      const matchesSearch =
        !query ||
        `${video.title} ${video.creator} ${video.description} ${video.tag}`.toLowerCase().includes(query)
      return matchesFilter && matchesCategory && matchesNavigation && matchesSearch
    })
  }, [activeCategory, activeFilter, activeNav, feedVideos, followingIds, search, watchHistoryIds])


  const categoryOptions = useMemo(
    () => [...new Set(feedVideos.map((video) => video.tag).filter(Boolean))].sort(),
    [feedVideos],
  )
  const suggestedVideos = useMemo(() => {
    const seen = new Set<string>()
    return feedVideos.filter((video) => {
      if (!video.creatorId || video.creatorId === session?.user.id || seen.has(video.creatorId)) return false
      seen.add(video.creatorId)
      return true
    }).slice(0, 3)
  }, [feedVideos, session?.user.id])
  const popularCategories = useMemo(() => {
    const categories = new Map<string, { name: string; videos: number; views: number }>()
    for (const video of feedVideos) {
      const name = video.tag.trim()
      if (!name) continue
      const current = categories.get(name) ?? { name, videos: 0, views: 0 }
      current.videos += 1
      current.views += video.viewsCount ?? 0
      categories.set(name, current)
    }
    return [...categories.values()]
      .sort((left, right) => right.views - left.views || right.videos - left.videos)
      .slice(0, 3)
  }, [feedVideos])
  const storyItems = useMemo<Story[]>(() => [
    {
      name: signedIn ? 'Your story' : 'Add story',
      avatar: profile?.avatar_url ?? '',
      image: '',
      isOwn: true,
    },
    ...storyFeed,
  ], [profile?.avatar_url, signedIn, storyFeed])
  const featuredLongVideo = feedVideos.find((video) => video.format === 'long')

  function requireSignIn(): boolean {
    if (authStatus === 'loading') {
      setToast('Checking your sign-in status. Please try again in a moment.')
      return false
    }
    if (!session) {
      setAuthStep('email')
      setAuthMessage('')
      setAuthError(false)
      setAuthOpen(true)
      return false
    }
    if (profileStatus !== 'ready') {
      setToast(profileError || 'Your account profile is still loading. Please try again shortly.')
      return false
    }
    return true
  }

  function handleProtectedAction(action: string) {
    if (!requireSignIn()) return
    setToast(`${action} is not connected yet. No changes were made.`)
  }

  function openVideoReport(video: Video) {
    if (!requireSignIn()) return
    if (video.isDemo || !supabase) {
      setToast('Reports are unavailable for preview content.')
      return
    }
    setReportingVideo(video)
    setReportCategory('other')
    setReportDetails('')
    setReportError('')
  }

  function setActionPending(key: string, pending: boolean) {
    setPendingActions((current) => {
      const next = { ...current }
      if (pending) next[key] = 'pending'
      else delete next[key]
      return next
    })
  }

  function updateFeedVideo(videoId: string, update: (video: Video) => Video) {
    setFeedVideos((current) => current.map((video) => video.id === videoId ? update(video) : video))
  }

  const loadMoreVideos = useCallback(async () => {
    if (!supabase || isLoadingMore || !feedHasMore) return
    const lastVideo = [...feedVideos].reverse().find((video) => !video.isDemo && video.createdAt)
    if (!lastVideo?.createdAt) {
      setFeedError('The feed cursor is unavailable. Refresh the feed and try again.')
      setFeedStatus('error')
      return
    }
    const requestedUserId = session?.user.id
    const requestedSearch = serverSearch
    setIsLoadingMore(true)
    try {
      const nextPage = await loadPublicFeed(
        supabase,
        { createdAt: lastVideo.createdAt, id: lastVideo.id },
        serverSearch,
      )
      if (session?.user.id !== requestedUserId || serverSearchRef.current !== requestedSearch) return
      const existingIds = new Set(feedVideos.map((video) => video.id))
      const nextVideos = nextPage
        .filter((video) => !existingIds.has(video.id))
        .map((video) => toFeedVideo({ ...video, followedByMe: followingIds.has(video.creatorId) }))
      setFeedVideos((current) => [...current, ...nextVideos])
      setFeedHasMore(nextPage.length === 24)
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not load more videos.')
    } finally {
      setIsLoadingMore(false)
    }
  }, [feedHasMore, feedVideos, followingIds, isLoadingMore, serverSearch, session])

  useEffect(() => {
    if (!feedHasMore || feedStatus !== 'ready' || isLoadingMore || !supabase) return
    const sentinel = feedSentinelRef.current
    if (!sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMoreVideos()
    }, { rootMargin: '600px 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [feedHasMore, feedStatus, isLoadingMore, loadMoreVideos])

  async function handleToggleLike(video: Video) {
    if (!requireSignIn()) return
    if (video.isDemo || !supabase || !session) {
      setToast('Preview content is not connected to a database. No like was saved.')
      return
    }
    const liked = !video.likedByMe
    const key = `like:${video.id}`
    setActionPending(key, true)
    try {
      await setVideoLiked(supabase, video.id, session.user.id, liked)
      updateFeedVideo(video.id, (current) => ({
        ...current,
        likedByMe: liked,
        likesCount: Math.max(0, (current.likesCount ?? 0) + (liked ? 1 : -1)),
        likes: compactCount(Math.max(0, (current.likesCount ?? 0) + (liked ? 1 : -1))),
      }))
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not update like.')
    } finally {
      setActionPending(key, false)
    }
  }

  async function handleToggleSave(video: Video) {
    if (!requireSignIn()) return
    if (video.isDemo || !supabase || !session) {
      setToast('Preview content is not connected to a database. No save was made.')
      return
    }
    const saved = !video.savedByMe
    const key = `save:${video.id}`
    setActionPending(key, true)
    try {
      await setVideoSaved(supabase, video.id, session.user.id, saved)
      updateFeedVideo(video.id, (current) => ({ ...current, savedByMe: saved }))
      setToast(saved ? 'Video saved.' : 'Video removed from saved.')
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not update saved video.')
    } finally {
      setActionPending(key, false)
    }
  }

  async function handleToggleFollow(video: Video) {
    if (!requireSignIn()) return
    const creatorId = video.creatorId
    if (video.isDemo || !creatorId || !supabase || !session) {
      setToast('Preview creators are not connected to a database. No follow was saved.')
      return
    }
    if (creatorId === session.user.id) return
    const followed = !followingIds.has(creatorId)
    const key = `follow:${creatorId}`
    setActionPending(key, true)
    try {
      await setCreatorFollowed(supabase, creatorId, session.user.id, followed)
      setFollowingIds((current) => {
        const next = new Set(current)
        if (followed) next.add(creatorId)
        else next.delete(creatorId)
        return next
      })
      updateFeedVideo(video.id, (current) => ({ ...current, followedByMe: followed }))
      setToast(followed ? `Following ${video.creator}.` : `Unfollowed ${video.creator}.`)
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not update follow.')
    } finally {
      setActionPending(key, false)
    }
  }

  function closePublicCreator() {
    profileRequestRef.current += 1
    setPublicCreatorStatus('idle')
    setProfileVideosLoading(false)
  }

  async function openPublicCreator(creatorId: string | undefined) {
    const client = supabase
    if (!creatorId || !client) return
    const request = ++profileRequestRef.current
    setMenuOpen(false)
    setPublicCreator(null)
    setProfileVideos([])
    setProfilePinned(null)
    setProfileHasMore(false)
    setProfileVideosLoading(false)
    setPublicCreatorError('')
    setPublicCreatorStatus('loading')
    try {
      const [creator, page] = await Promise.all([
        loadPublicCreator(client, creatorId),
        loadPublicCreatorVideos(client, creatorId),
      ])
      if (profileRequestRef.current !== request) return
      const pinned = creator.pinnedVideoId
        ? page.find(video => video.id === creator.pinnedVideoId) ?? await loadPublicVideoById(client, creator.pinnedVideoId).catch(() => null)
        : null
      if (profileRequestRef.current !== request) return
      setPublicCreator(creator)
      setCreatorBadges(current => new Map(current).set(creatorId, creator))
      setProfileVideos(page.map(toFeedVideo))
      setProfileHasMore(page.length === 24)
      setProfilePinned(pinned?.creatorId === creatorId ? toFeedVideo(pinned) : null)
      setPublicCreatorStatus('ready')
    } catch (error: unknown) {
      if (profileRequestRef.current !== request) return
      setPublicCreatorError(error instanceof Error ? error.message : 'Could not load creator profile.')
      setPublicCreatorStatus('error')
    }
  }

  async function loadMoreCreatorVideos() {
    const client = supabase
    const last = profileVideos.at(-1)
    if (!client || !publicCreator || !last?.createdAt || profileVideosLoading) return
    const request = profileRequestRef.current
    setProfileVideosLoading(true)
    try {
      const page = await loadPublicCreatorVideos(client, publicCreator.id, { createdAt: last.createdAt, id: last.id })
      if (profileRequestRef.current !== request) return
      setProfileVideos(current => [...current, ...page.filter(video => !current.some(item => item.id === video.id)).map(toFeedVideo)])
      setProfileHasMore(page.length === 24)
    } catch { if (profileRequestRef.current === request) setToast('Could not load more creator videos.') }
    finally { if (profileRequestRef.current === request) setProfileVideosLoading(false) }
  }

  async function handleTogglePin(video: Video) {
    const creator = publicCreator
    if (!supabase || !creator || creator.id !== session?.user.id || video.creatorId !== creator.id || pinPending) return
    const request = profileRequestRef.current
    const nextPinnedId = creator.pinnedVideoId === video.id ? null : video.id
    setPinPending(true)
    try {
      await setPinnedVideo(supabase, nextPinnedId)
      setCreatorBadges(current => new Map(current).set(creator.id, { verifiedUntil: current.get(creator.id)?.verifiedUntil ?? creator.verifiedUntil, pinnedVideoId: nextPinnedId }))
      if (profileRequestRef.current === request) {
        setPublicCreator(current => current?.id === creator.id ? { ...current, pinnedVideoId: nextPinnedId } : current)
        setProfilePinned(nextPinnedId ? video : null)
      }
      setToast(nextPinnedId ? 'Video pinned.' : 'Video unpinned.')
    } catch { setToast('Could not update pinned video.') }
    finally { setPinPending(false) }
  }

  async function handleWatchPosition(video: Video, positionSeconds: number, completed: boolean) {
    if (!session?.user.id || !supabase || video.isDemo) return
    setWatchHistoryIds((current) => new Set(current).add(video.id))
    try {
      await saveWatchHistory(supabase, session.user.id, video.id, positionSeconds, completed)
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not save watch history.')
    }
  }

  function openComments(video: Video) {
    setActiveCommentsVideo(video)
    setComments([])
    setCommentsError('')
    setCommentDraft('')
    setReplyingTo(null)
    const requestId = commentsRequestRef.current + 1
    commentsRequestRef.current = requestId
    if (!supabase || video.isDemo) {
      setCommentsStatus('unavailable')
      return
    }
    setCommentsStatus('loading')
    void loadComments(supabase, video.id).then((loaded) => {
      if (commentsRequestRef.current !== requestId) return
      setComments(loaded)
      setCommentsStatus('ready')
    }).catch((error: unknown) => {
      if (commentsRequestRef.current !== requestId) return
      setCommentsError(error instanceof Error ? error.message : 'Could not load comments.')
      setCommentsStatus('error')
    })
  }

  function openStory(story: Story) {
    if (story.isOwn) {
      openNewStory()
      return
    }
    setStoryImageError(false)
    setActiveStory(story)
    if (story.id && session?.user.id && supabase) {
      void recordStoryView(supabase, story.id, session.user.id).then(() => {
        setStoryFeed((current) => current.map((item) => item.id === story.id ? { ...item, isNew: false } : item))
      }).catch((error: unknown) => {
        setToast(error instanceof Error ? error.message : 'Could not record story view.')
      })
    }
  }

  function navigateStory(direction: -1 | 1) {
    if (!activeStory?.id) return
    const currentIndex = storyFeed.findIndex((story) => story.id === activeStory.id)
    const nextStory = storyFeed[currentIndex + direction]
    if (nextStory) openStory(nextStory)
  }

  function closeComments() {
    commentsRequestRef.current += 1
    setActiveCommentsVideo(null)
    setReplyingTo(null)
  }

  async function handleDeleteComment(comment: VideoComment) {
    const client = supabase
    const video = activeCommentsVideo
    const userId = session?.user.id
    if (!client || !video || video.isDemo || !userId || deletingCommentId ||
        (comment.authorId !== userId && video.creatorId !== userId)) return
    if (!window.confirm('Delete this comment and its replies?')) return
    const request = commentsRequestRef.current
    setDeletingCommentId(comment.id)
    try {
      await deleteComment(client, comment.id)
      // The server may cascade replies beyond the first page; reload actual running totals.
      const [updated, fresh] = await Promise.all([
        loadComments(client, video.id),
        loadPublicVideoById(client, video.id),
      ])
      if (fresh) updateFeedVideo(video.id, current => ({ ...current, comments: fresh.comments }))
      if (commentsRequestRef.current === request) {
        setComments(updated)
        setReplyingTo(current => current && updated.some(item => item.id === current.id) ? current : null)
        setCommentsError('')
      }
      setToast('Comment deleted.')
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not update comments. Reopen the comments to refresh.')
    } finally { setDeletingCommentId('') }
  }

  async function handleCommentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!requireSignIn() || !activeCommentsVideo || !supabase || !session) return
    if (activeCommentsVideo.isDemo) {
      setToast('Preview content is not connected to a database. No comment was posted.')
      return
    }
    const body = commentDraft.trim()
    if (!body) return
    if (body.length > 500) {
      setCommentsError('Comments must be 500 characters or fewer.')
      return
    }
    setIsPostingComment(true)
    setCommentsError('')
    try {
      const newComment = await addComment(
        supabase,
        activeCommentsVideo.id,
        session.user.id,
        body,
        replyingTo?.id ?? null,
      )
      setComments((current) => [...current, newComment])
      setCommentDraft('')
      setReplyingTo(null)
      setCommentsStatus('ready')
      updateFeedVideo(activeCommentsVideo.id, (current) => ({ ...current, comments: current.comments + 1 }))
    } catch (error: unknown) {
      setCommentsError(error instanceof Error ? error.message : 'Could not post comment.')
    } finally {
      setIsPostingComment(false)
    }
  }

  async function handleReportSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!requireSignIn() || !reportingVideo || reportingVideo.isDemo || !session || !supabase) return
    const details = reportDetails.trim()
    if (details.length > 1000) {
      setReportError('Details must be 1,000 characters or fewer.')
      return
    }
    setIsSubmittingReport(true)
    setReportError('')
    try {
      const { error } = await supabase.from('video_reports').insert({
        video_id: reportingVideo.id,
        reporter_id: session.user.id,
        category: reportCategory,
        details,
      })
      if (error) throw new Error(error.message)
      setReportingVideo(null)
      setToast('Report submitted.')
    } catch (error: unknown) {
      setReportError(error instanceof Error ? error.message : 'Could not submit report.')
    } finally {
      setIsSubmittingReport(false)
    }
  }

  function markVideoPurchased(videoId: string) {
    setPurchasedVideoIds((current) => new Set(current).add(videoId))
    updateFeedVideo(videoId, (current) => ({ ...current, purchasedByMe: true }))
    setActiveVideo((current) => current?.id === videoId ? { ...current, purchasedByMe: true } : current)
  }

  async function handlePurchase(video: Video) {
    if (!requireSignIn()) return
    if (video.isDemo || video.visibility !== 'exclusive' || !supabase) {
      setToast('This preview is not connected to a purchase service. No payment was started.')
      return
    }
    if (video.purchasedByMe || purchasedVideoIds.has(video.id)) {
      markVideoPurchased(video.id)
      setToast('You already own this video.')
      return
    }
    setPurchasePendingId(video.id)
    let checkoutOpened = false
    try {
      const order = responseRecord(await apiFetch('/v1/payments/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ videoId: video.id }),
      }))
      if (order.alreadyPurchased === true) {
        markVideoPurchased(video.id)
        setToast('You already own this video.')
        return
      }
      if (
        typeof order.orderId !== 'string' ||
        typeof order.razorpayOrderId !== 'string' ||
        typeof order.keyId !== 'string' ||
        typeof order.amount !== 'number' ||
        typeof order.currency !== 'string'
      ) {
        throw new Error('The payment service returned an invalid order.')
      }

      await loadRazorpayCheckout()
      if (!window.Razorpay) throw new Error('Razorpay Checkout is unavailable in this browser.')
      const checkout = new window.Razorpay({
        key: order.keyId,
        order_id: order.razorpayOrderId,
        amount: order.amount,
        currency: order.currency,
        name: 'loop.',
        description: video.title,
        theme: { color: '#e97868' },
        modal: {
          ondismiss: () => setPurchasePendingId(''),
        },
        handler: async (payment) => {
          try {
            if (payment.razorpay_order_id !== order.razorpayOrderId) {
              throw new Error('The payment response did not match this order.')
            }
            const confirmation = responseRecord(await apiFetch('/v1/payments/verify', {
              method: 'POST',
              body: JSON.stringify({
                orderId: order.orderId,
                razorpayPaymentId: payment.razorpay_payment_id,
                razorpaySignature: payment.razorpay_signature,
              }),
            }))
            if (confirmation.verified !== true) throw new Error('The server could not verify this payment.')
            markVideoPurchased(video.id)
            setToast('Payment verified. The full video is unlocked.')
          } catch (error: unknown) {
            setToast(error instanceof Error ? error.message : 'Payment verification failed.')
          } finally {
            setPurchasePendingId('')
          }
        },
      })
      checkout.open()
      checkoutOpened = true
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not start secure checkout.')
    } finally {
      if (!checkoutOpened) setPurchasePendingId('')
    }
  }

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('v')
    const client = supabase
    if (!id || !client || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return
    let active = true
    void loadPublicVideoById(client, id).then(video => {
      if (!active) return
      if (video) setActiveVideo(toFeedVideo(video))
      else setToast('That video is not available.')
    }).catch(() => { if (active) setToast('Could not open the shared video.') })
    return () => { active = false }
  }, [session?.user.id])

  function shareUrl(video: Video) {
    return new URL('/?v=' + encodeURIComponent(video.id), window.location.origin).href
  }

  async function copyShare(video: Video) {
    try {
      await navigator.clipboard.writeText(shareUrl(video))
      setToast('Link copied.')
      setShareTarget(null)
    } catch {
      setToast('Select and copy the link below.')
    }
  }

  async function nativeShare(video: Video) {
    try {
      await navigator.share({ title: video.title, url: shareUrl(video) })
      setShareTarget(null)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) await copyShare(video)
    }
  }

  function handleNavigation(label: string, gated = false) {
    if (gated) {
      if (!requireSignIn()) return
      setActiveNav(label)
      setMenuOpen(false)
      return
    }
    setActiveNav(label)
    if (label === 'Explore' || label === 'For you') setActiveFilter('For you')
    if (label !== activeNav && (label === 'Explore' || activeNav === 'Explore')) window.scrollTo(0, 0)
    setMenuOpen(false)
  }

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) {
      setAuthError(true)
      setAuthMessage(supabaseConfigError ?? 'Supabase is not configured.')
      return
    }

    setIsSendingLink(true)
    setAuthMessage('')
    setAuthError(false)
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: authEmail.trim(),
        options: { shouldCreateUser: true },
      })
      if (error) {
        setAuthError(true)
        setAuthMessage(error.message)
        return
      }
      setAuthStep('otp')
      setAuthToken('')
      setAuthMessage(`Enter the verification code sent to ${authEmail.trim()}.`)
    } catch (error: unknown) {
      setAuthError(true)
      setAuthMessage(error instanceof Error ? error.message : 'Could not request a sign-in link.')
    } finally {
      setIsSendingLink(false)
    }
  }

  async function handleVerifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return

    setIsVerifyingOtp(true)
    setAuthError(false)
    setAuthMessage('')
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: authEmail.trim(),
        token: authToken.trim(),
        type: 'email',
      })
      if (error) {
        setAuthError(true)
        setAuthMessage(error.message)
        return
      }
      setAuthMessage('You’re signed in. Loading your profile…')
    } catch (error: unknown) {
      setAuthError(true)
      setAuthMessage(error instanceof Error ? error.message : 'Could not verify the code.')
    } finally {
      setIsVerifyingOtp(false)
    }
  }

  function openProfileEditor() {
    if (!requireSignIn()) return
    if (!profile) {
      setToast(profileError || 'Your profile is still loading.')
      return
    }
    setProfileForm({
      username: profile.username,
      display_name: profile.display_name,
      avatar_url: profile.avatar_url ?? '',
      bio: profile.bio ?? '',
    })
    setProfileFormError('')
    setProfileEditorOpen(true)
  }

  function closeMyVideos() {
    myVideosRequestRef.current += 1
    setMyVideosOpen(false)
    setMyVideosLoading(false)
    setMyVideos([])
  }

  async function openMyVideos(append = false) {
    const client = supabase
    if (!requireSignIn() || !client || !session?.user.id || (append && myVideosLoading)) return
    const last = append ? myVideos.at(-1) : undefined
    if (append && !last) return
    const request = ++myVideosRequestRef.current
    setMyVideosOpen(true)
    setMenuOpen(false)
    setMyVideosLoading(true)
    setMyVideosError('')
    if (!append) { setMyVideos([]); setMyVideosHasMore(false) }
    try {
      const page = await loadMyVideos(client, last ? { createdAt: last.createdAt, id: last.id } : undefined)
      if (myVideosRequestRef.current !== request) return
      setMyVideos(current => append ? [...current, ...page.filter(item => !current.some(old => old.id === item.id))] : page)
      setMyVideosHasMore(page.length === 24)
    } catch {
      if (myVideosRequestRef.current === request) setMyVideosError('Could not load your videos. Try refreshing.')
    } finally {
      if (myVideosRequestRef.current === request) setMyVideosLoading(false)
    }
  }

  async function removeLibraryVideo(item: CreatorVideoItem) {
    if (!session?.user.id || item.stage === 'processing' || item.stage === 'review' || removingVideoId) return
    if (!window.confirm(`Permanently remove “${item.title}”? Its associated comments and media will be removed. Purchased or reported videos cannot be removed here.`)) return
    const request = myVideosRequestRef.current
    const userId = session.user.id
    setRemovingVideoId(item.id)
    try {
      const result = responseRecord(await apiFetch(`/v1/videos/${encodeURIComponent(item.id)}`, { method: 'DELETE' }))
      if (result.deleted !== true) throw new Error('Removal was not confirmed.')
      if (sessionUserIdRef.current !== userId) return
      if (myVideosRequestRef.current === request) setMyVideos(current => current.filter(video => video.id !== item.id))
      setFeedVideos(current => current.filter(video => video.id !== item.id))
      setProfileVideos(current => current.filter(video => video.id !== item.id))
      setProfilePinned(current => current?.id === item.id ? null : current)
      setPublicCreator(current => current?.pinnedVideoId === item.id ? { ...current, pinnedVideoId: null } : current)
      setCreatorBadges(current => {
        const next = new Map(current)
        const previous = next.get(userId)
        if (previous?.pinnedVideoId === item.id) next.set(userId, { ...previous, pinnedVideoId: null })
        return next
      })
      setActiveVideo(current => current?.id === item.id ? null : current)
      setToast('Video removed. Storage cleanup has been queued.')
    } catch (error: unknown) {
      if (sessionUserIdRef.current === userId) setToast(error instanceof Error ? error.message : 'Could not remove this video.')
    } finally { setRemovingVideoId('') }
  }

  async function playLibraryVideo(item: CreatorVideoItem) {
    if (!supabase || item.stage !== 'ready') return
    const request = myVideosRequestRef.current
    try {
      const video = await loadPublicVideoById(supabase, item.id)
      if (myVideosRequestRef.current !== request) return
      if (!video || video.creatorId !== session?.user.id) throw new Error('Video unavailable.')
      closeMyVideos()
      setActiveVideo(toFeedVideo(video))
    } catch {
      if (myVideosRequestRef.current === request) setMyVideosError('This video is currently unavailable.')
    }
  }

  async function openCreatorStudio() {
    if (!requireSignIn() || !supabase) return
    setCreatorDashboardOpen(true)
    setCreatorDashboardStatus('loading')
    setCreatorDashboardError('')
    try {
      const [stats, payouts] = await Promise.all([
        loadCreatorDashboard(supabase),
        loadCreatorPayoutHistory(supabase),
      ])
      setCreatorDashboardStats(stats)
      setCreatorPayouts(payouts)
      setCreatorDashboardStatus('ready')
    } catch (error: unknown) {
      setCreatorDashboardError(error instanceof Error ? error.message : 'Could not load creator studio.')
      setCreatorDashboardStatus('error')
    }
  }

  async function handleProfileSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!requireSignIn() || !session || !supabase) return

    const username = profileForm.username.trim()
    const displayName = profileForm.display_name.trim()
    const avatarUrl = profileForm.avatar_url.trim()
    const bio = profileForm.bio.trim()
    if (username.length < 3 || username.length > 32) {
      setProfileFormError('Username must be between 3 and 32 characters.')
      return
    }
    if (!displayName || displayName.length > 80) {
      setProfileFormError('Display name is required and must be 80 characters or fewer.')
      return
    }
    if (bio.length > 160) {
      setProfileFormError('Bio must be 160 characters or fewer.')
      return
    }
    if (avatarUrl) {
      try {
        if (new URL(avatarUrl).protocol !== 'https:') throw new Error()
      } catch {
        setProfileFormError('Avatar URL must be a valid HTTPS URL.')
        return
      }
    }

    setIsSavingProfile(true)
    setProfileFormError('')
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({
          username,
          display_name: displayName,
          avatar_url: avatarUrl || null,
          bio,
        })
        .eq('id', session.user.id)
        .select('id, username, display_name, avatar_url, bio')
        .single()
      if (error) {
        setProfileFormError(error.message)
        return
      }
      setProfile(data)
      setProfileEditorOpen(false)
      setToast('Profile updated.')
    } catch (error: unknown) {
      setProfileFormError(error instanceof Error ? error.message : 'Could not save your profile.')
    } finally {
      setIsSavingProfile(false)
    }
  }

  function changeAuthEmail() {
    setAuthStep('email')
    setAuthToken('')
    setAuthMessage('')
    setAuthError(false)
  }

  function openAuthDialog() {
    setAuthStep('email')
    setAuthMessage('')
    setAuthError(false)
    setAuthOpen(true)
  }

  async function handleResendOtp() {
    if (!supabase) return
    setIsSendingLink(true)
    setAuthError(false)
    setAuthMessage('')
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: authEmail.trim(),
        options: { shouldCreateUser: true },
      })
      if (error) {
        setAuthError(true)
        setAuthMessage(error.message)
        return
      }
      setAuthMessage(`A new verification code was sent to ${authEmail.trim()}.`)
    } catch (error: unknown) {
      setAuthError(true)
      setAuthMessage(error instanceof Error ? error.message : 'Could not resend the verification code.')
    } finally {
      setIsSendingLink(false)
    }
  }

  async function handleSignOut() {
    if (!supabase) return
    setIsSigningOut(true)
    try {
      const { error } = await supabase.auth.signOut()
      if (error) setToast(`Could not sign out: ${error.message}`)
      else setToast('You are signed out.')
    } catch (error: unknown) {
      setToast(error instanceof Error ? `Could not sign out: ${error.message}` : 'Could not sign out.')
    } finally {
      setIsSigningOut(false)
    }
  }

  function handleUpload() {
    if (!requireSignIn()) return
    setUploadMessage('')
    setUploadMessageError(false)
    setUploadProgress(0)
    setUploadCanCancel(false)
    setUploadDeclaration(false)
    setUploadModalOpen(true)
  }

  const openNewStory = () => {
    if (!requireSignIn()) return
    setStoryUploadError('')
    setSelectedStoryFile(null)
    setStoryDeclaration(false)
    setStoryUploadOpen(true)
  }

  function handleVideoFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null
    setUploadDeclaration(false)
    setSelectedUploadFile(file && file.size <= 500 * 1024 * 1024 ? file : null)
    setUploadDuration(0)
    setUploadMessage('')
    if (!file) return
    if (file.size > 500 * 1024 * 1024) {
      event.target.value = ''
      setUploadMessage('Video must be no larger than 500 MB (500 MiB).')
      setUploadMessageError(true)
      return
    }
    const url = URL.createObjectURL(file)
    const probe = document.createElement('video')
    probe.preload = 'metadata'
    probe.onloadedmetadata = () => {
      const duration = Number.isFinite(probe.duration) && probe.duration >= 1 ? Math.ceil(probe.duration) : 0
      setUploadDuration(duration)
      if (duration > 0) setUploadPreviewSeconds(previous => String(Math.min(Math.max(1, Number(previous) || 15), duration, 120)))
      setUploadFormat(duration > 120 ? 'long' : 'short')
      URL.revokeObjectURL(url)
    }
    probe.onerror = () => {
      setUploadMessage('Could not read the video duration. Choose another video file.')
      setUploadMessageError(true)
      URL.revokeObjectURL(url)
    }
    probe.src = url
  }

  function cancelVideoUpload() {
    if (!uploadCanCancel || !activeUploadIdRef.current || !uploadAbortControllerRef.current) {
      setToast('The secure upload is still being prepared. You can cancel once setup finishes.')
      return
    }
    uploadCancelRequestedRef.current = true
    setIsCancellingUpload(true)
    setUploadMessage('Cancelling the upload and removing its temporary parts…')
    setUploadMessageError(false)
    uploadAbortControllerRef.current.abort()
  }

  async function handleVideoUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!requireSignIn() || !session) return
    if (!uploadDeclaration) { setUploadMessage('Confirm the content declaration before uploading.'); setUploadMessageError(true); return }
    const file = selectedUploadFile
    const title = uploadTitle.trim()
    const category = uploadCategory.trim()
    const requestedPreviewSeconds = Number(uploadPreviewSeconds)
    const previewSeconds = Number.isSafeInteger(requestedPreviewSeconds) ? Math.min(requestedPreviewSeconds, uploadDuration) : requestedPreviewSeconds
    const priceRupees = Number(uploadPrice)
    const priceMinor = uploadVisibility === 'exclusive' ? Math.round(priceRupees * 100) : null
    const contentType = file?.type || (
      file?.name.toLowerCase().endsWith('.mp4') ? 'video/mp4' :
        file?.name.toLowerCase().endsWith('.mov') ? 'video/quicktime' :
          file?.name.toLowerCase().endsWith('.webm') ? 'video/webm' :
            file?.name.toLowerCase().endsWith('.mkv') ? 'video/x-matroska' : ''
    )
    if (!file || !contentType || !title) {
      setUploadMessage('Choose a supported video file and add a title.')
      setUploadMessageError(true)
      return
    }
    if (file.size < 1 || file.size > 500 * 1024 * 1024) {
      setUploadMessage('Video must be no larger than 500 MB (500 MiB).')
      setUploadMessageError(true)
      return
    }
    if (uploadDuration < 1 || uploadDuration > 1800) {
      setUploadMessage('Videos must be between 1 second and 30 minutes.')
      setUploadMessageError(true)
      return
    }
    if (uploadFormat === 'short' && uploadDuration > 120) {
      setUploadMessage('Choose the format that matches the video duration.')
      setUploadMessageError(true)
      return
    }
    if (uploadVisibility === 'exclusive' && (!Number.isFinite(priceRupees) || priceMinor === null || priceMinor < 100)) {
      setUploadMessage('Enter a price of at least ₹1 for an exclusive video.')
      setUploadMessageError(true)
      return
    }
    if (!category || category.length > 48) {
      setUploadMessage('Category must be between 1 and 48 characters.')
      setUploadMessageError(true)
      return
    }
    if (!Number.isInteger(previewSeconds) || previewSeconds < 1 || previewSeconds > Math.min(uploadDuration, 120)) {
      setUploadMessage('Preview length must be between 1 second and 2 minutes.')
      setUploadMessageError(true)
      return
    }

    const metadata = JSON.stringify({
      fileName: file.name,
      fileSize: file.size,
      lastModified: file.lastModified,
      title,
      description: uploadDescription.trim(),
      category,
      format: uploadFormat,
      visibility: uploadVisibility,
      priceMinor,
      previewSeconds,
    })
    const resumeKey = `loop.upload.${session.user.id}`
    let uploadId = ''
    let videoId = ''
    let resumeMetadata = ''
    try {
      const saved = localStorage.getItem(resumeKey)
      if (saved) {
        const resume = responseRecord(JSON.parse(saved) as unknown)
        if (typeof resume.metadata === 'string' && resume.metadata === metadata &&
          typeof resume.uploadId === 'string' && typeof resume.videoId === 'string') {
          uploadId = resume.uploadId
          videoId = resume.videoId
          resumeMetadata = resume.metadata
        }
      }
    } catch {
      setUploadMessage('This browser cannot store resume information. Keep this page open while uploading.')
    }

    const controller = new AbortController()
    uploadAbortControllerRef.current = controller
    activeUploadIdRef.current = uploadId
    uploadCancelRequestedRef.current = false
    setIsCancellingUpload(false)
    setUploadCanCancel(Boolean(uploadId))
    setIsUploading(true)
    setUploadMessage('Preparing a secure upload…')
    setUploadMessageError(false)
    let keepResume = false
    try {
      if (!uploadId) {
        const created = responseRecord(await apiFetch('/v1/uploads', {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            title,
            description: uploadDescription.trim(),
            format: uploadFormat,
            durationSeconds: uploadDuration,
            visibility: uploadVisibility,
            priceMinor,
            previewSeconds,
            category,
            totalBytes: file.size,
            contentType,
            contentDeclaration: 'v1',
          }),
        }))
        if (typeof created.uploadId !== 'string' || typeof created.videoId !== 'string' || typeof created.partSizeBytes !== 'number') {
          throw new Error('The upload service returned invalid upload details.')
        }
        uploadId = created.uploadId
        videoId = created.videoId
        resumeMetadata = metadata
        activeUploadIdRef.current = uploadId
        setUploadCanCancel(true)
      }

      try {
        localStorage.setItem(resumeKey, JSON.stringify({ uploadId, videoId, metadata: resumeMetadata }))
      } catch {
        setUploadMessage('Resume information could not be saved. Keep this page open until upload finishes.')
      }
      keepResume = true

      const state = responseRecord(await apiFetch(`/v1/uploads/${uploadId}`, {
        method: 'GET',
        signal: controller.signal,
      }))
      if (state.status === 'processing' || state.status === 'uploaded') {
        await apiFetch(`/v1/uploads/${uploadId}/complete`, {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ parts: [] }),
        })
        setUploadProgress(100)
        setUploadMessage(state.status === 'uploaded'
          ? 'Upload recovered. Video processing has been queued.'
          : 'This video is already uploaded and processing.')
        keepResume = false
      } else if (state.status === 'ready') {
        setUploadProgress(100)
        setUploadMessage('This video is ready.')
        keepResume = false
      } else if (state.status !== 'uploading') {
        throw new Error('This upload has expired or cannot be resumed. Start a new upload.')
      } else {
        const chunkSize = 16 * 1024 * 1024
        const partCount = Math.ceil(file.size / chunkSize)
        const partsByNumber = new Map<number, { partNumber: number; etag: string }>()
        if (Array.isArray(state.parts)) {
          for (const rawPart of state.parts) {
            const part = responseRecord(rawPart)
            if (typeof part.partNumber === 'number' && typeof part.etag === 'string') {
              partsByNumber.set(part.partNumber, { partNumber: part.partNumber, etag: part.etag })
            }
          }
        }
        for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
          const start = (partNumber - 1) * chunkSize
          const end = Math.min(file.size, start + chunkSize)
          const existingPart = partsByNumber.get(partNumber)
          if (existingPart) {
            setUploadProgress(Math.round((partNumber / partCount) * 90))
            continue
          }
          setUploadMessage(`Uploading part ${partNumber} of ${partCount}…`)
          const uploaded = responseRecord(await apiFetch(`/v1/uploads/${uploadId}/parts/${partNumber}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            signal: controller.signal,
            body: file.slice(start, end),
          }))
          if (typeof uploaded.etag !== 'string') throw new Error(`Upload part ${partNumber} returned no confirmation.`)
          partsByNumber.set(partNumber, { partNumber, etag: uploaded.etag })
          setUploadProgress(Math.round((partNumber / partCount) * 90))
        }
        setUploadMessage('Finalizing upload and starting video processing…')
        await apiFetch(`/v1/uploads/${uploadId}/complete`, {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({ parts: [...partsByNumber.values()].sort((a, b) => a.partNumber - b.partNumber) }),
        })
        setUploadProgress(100)
        setUploadMessage('Upload received. The server is compressing and preparing HLS playback.')
        keepResume = false
      }

      if (!keepResume) {
        try {
          localStorage.removeItem(resumeKey)
        } catch {
          setUploadMessage('Upload finished, but stale resume information could not be cleared.')
        }
      }
      setToast('Video upload accepted for processing.')
      setUploadModalOpen(false)
      setFeedStatus('loading')
      setFeedReload((value) => value + 1)
    } catch (error: unknown) {
      if (controller.signal.aborted && uploadCancelRequestedRef.current && uploadId) {
        try {
          const cancellation = responseRecord(await apiFetch(`/v1/uploads/${uploadId}`, { method: 'DELETE' }))
          if (cancellation.deleted !== true) throw new Error('The server did not confirm upload deletion.')
          setUploadProgress(0)
          setUploadMessage('Upload cancelled and temporary upload data removed.')
          setUploadMessageError(false)
          setToast('Upload cancelled.')
          try {
            localStorage.removeItem(resumeKey)
          } catch {
            setUploadMessage('Upload cancelled and temporary data removed, but this browser could not clear its resume note.')
          }
        } catch (cancelError: unknown) {
          setUploadMessage(cancelError instanceof Error
            ? `The upload was interrupted, but temporary data could not be removed: ${cancelError.message}`
            : 'The upload was interrupted, but temporary data could not be removed.')
          setUploadMessageError(true)
        }
      } else {
        setUploadMessage(error instanceof Error ? error.message : 'The video upload failed. No success was reported.')
        setUploadMessageError(true)
      }
    } finally {
      uploadAbortControllerRef.current = null
      activeUploadIdRef.current = ''
      uploadCancelRequestedRef.current = false
      setUploadCanCancel(false)
      setIsCancellingUpload(false)
      setIsUploading(false)
    }
  }

  async function handleStoryUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!requireSignIn() || !selectedStoryFile) return
    if (!storyDeclaration) { setStoryUploadError('Confirm the content declaration before sharing.'); return }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(selectedStoryFile.type) || selectedStoryFile.size > 10 * 1024 * 1024) {
      setStoryUploadError('Choose a JPEG, PNG, or WebP image up to 10 MB.')
      return
    }
    setIsUploadingStory(true)
    setStoryUploadError('')
    try {
      await apiFetch('/v1/stories', {
        method: 'POST',
        headers: { 'Content-Type': selectedStoryFile.type, 'X-Loop-Content-Declaration': 'v1' },
        body: selectedStoryFile,
      })
      setStoryUploadOpen(false)
      setToast('Story shared for 24 hours.')
      if (supabase) {
        try {
          const updatedStories = await loadPublicStories(supabase, apiBaseUrl())
          setStoryFeed(updatedStories.map(toStoryItem))
          setStoryStatus('ready')
        } catch {
          setStoryStatus('error')
          setToast('Story created, but the story list could not be refreshed.')
        }
      }
    } catch (error: unknown) {
      setStoryUploadError(error instanceof Error ? error.message : 'The story upload failed. No story was created.')
    } finally {
      setIsUploadingStory(false)
    }
  }

  async function handleStoryDelete(story: Story) {
    if (!requireSignIn() || !story.id || story.creatorId !== session?.user.id) return
    try {
      await apiFetch(`/v1/stories/${encodeURIComponent(story.id)}`, { method: 'DELETE' })
      setStoryFeed((current) => current.filter((item) => item.id !== story.id))
      setActiveStory(null)
      setToast('Story deleted.')
    } catch (error: unknown) {
      setToast(error instanceof Error ? error.message : 'Could not delete the story.')
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="mobile-menu icon-button" type="button" aria-label="Open menu" onClick={() => setMenuOpen(!menuOpen)}>
          <Menu size={21} />
        </button>
        <a className="brand" href="#" onClick={(event) => event.preventDefault()} aria-label="Loop home">
          <span className="brand-mark"><Play size={14} fill="currentColor" /></span>
          <span>loop<span className="brand-period">.</span></span>
        </a>
        {!isExplore && <label className="search-box">
          <Search size={17} />
          <input
            ref={searchInputRef}
            type="search"
            placeholder="Search videos, creators..."
            aria-label="Search videos and creators"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <kbd>⌘ K</kbd>
        </label>}
        <div className="topbar-actions">
          {signedIn ? (
            <>
              <button className="icon-button" type="button" aria-label="Messages" onClick={() => setChat({})}><MessageCircle size={19} /></button>
              <button className="icon-button notification-button" type="button" aria-label="Notifications" onClick={() => handleProtectedAction('Notifications')}>
                <Bell size={19} />
                <span className="notification-dot" />
              </button>
              <button className="profile-menu" type="button" onClick={() => setMenuOpen(!menuOpen)} aria-label="Account menu">
                {profile?.avatar_url ? (
                  <img className="signed-profile-photo" src={profile.avatar_url} alt="" />
                ) : (
                  <span className="signed-avatar">{(profile?.display_name || profile?.username || session?.user.email || 'U').slice(0, 1).toUpperCase()}</span>
                )}
                <ChevronDown size={15} />
              </button>
            </>
          ) : (
            <>
              <button className="sign-in-link" type="button" disabled={authStatus === 'loading'} onClick={openAuthDialog}>
                {authStatus === 'loading' ? 'Checking…' : 'Log in'}
              </button>
              <button className="button button-dark top-signup" type="button" disabled={authStatus === 'loading'} onClick={openAuthDialog}>
                Get started <ArrowRight size={15} />
              </button>
            </>
          )}
        </div>
      </header>

      <div className={`workspace${isExplore ? ' workspace-explore' : ''}`}>
        <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
          <div className="sidebar-scroll">
            <div className="sidebar-label">MENU</div>
            <nav className="main-nav" aria-label="Main navigation">
              {navigation.map(({ label, icon: Icon, gated }) => (
                <button
                  type="button"
                  className={`nav-item ${activeNav === label ? 'nav-item-active' : ''}`}
                  key={label}
                  onClick={() => handleNavigation(label, gated)}
                >
                  <Icon size={19} strokeWidth={activeNav === label ? 2.2 : 1.8} />
                  <span>{label}</span>
                  {gated && !signedIn && <LockKeyhole className="nav-lock" size={13} />}
                  {label === 'Explore' && <span className="nav-new">NEW</span>}
                </button>
              ))}
            </nav>

            <div className="sidebar-divider" />
            <div className="sidebar-label">YOUR SPACE</div>
            <button type="button" className="nav-item" onClick={handleUpload}>
              <Upload size={19} strokeWidth={1.8} />
              <span>Upload video</span>
              {!signedIn && <LockKeyhole className="nav-lock" size={13} />}
            </button>
            <button type="button" className="nav-item" onClick={openNewStory}>
              <Plus size={19} strokeWidth={1.8} />
              <span>Add to story</span>
              {!signedIn && <LockKeyhole className="nav-lock" size={13} />}
            </button>

            <div className="sidebar-divider" />
            <div className="sidebar-label followed-label">
              CREATORS TO FOLLOW <button type="button" onClick={() => handleNavigation('Following', true)}>See all</button>
            </div>
            <div className="creator-list">
              {suggestedVideos.map((video) => (
                <button
                  className="creator-suggestion"
                  type="button"
                  key={video.creatorId}
                  onClick={() => handleToggleFollow(video)}
                  disabled={Boolean(pendingActions[`follow:${video.creatorId}`])}
                >
                  <Avatar src={video.avatar} name={video.creator} size="small" />
                  <span className="creator-suggestion-text"><strong>{video.creator}</strong><small>{video.handle}</small></span>
                  {followingIds.has(video.creatorId ?? '') ? <Check size={16} className="creator-plus" /> : <Plus size={16} className="creator-plus" />}
                </button>
              ))}
              {feedStatus === 'loading' && <span className="creator-empty">Finding creators…</span>}
              {feedStatus === 'ready' && suggestedVideos.length === 0 && <span className="creator-empty">New creators will appear here.</span>}
              {feedStatus === 'error' && <span className="creator-empty">Creator suggestions are unavailable.</span>}
            </div>

            <div className="sidebar-note">
              <Sparkles size={16} />
              <div><strong>A little more you.</strong><p>Follow creators to make your feed feel like home.</p></div>
            </div>
          </div>
          <div className="sidebar-footer">
            {signedIn ? (
              <>
                <div className="account-summary">
                  <Avatar
                    src={profile?.avatar_url ?? ''}
                    name={profile?.display_name || profile?.username || 'Your profile'}
                    size="small"
                  />
                  <span>
                    <strong>{profile?.display_name || profile?.username || session?.user.email || 'Your account'}</strong>
                    <small>
                      {profileStatus === 'loading'
                        ? 'Loading profile…'
                        : profile?.username
                          ? `@${profile.username}`
                          : 'Profile unavailable'}
                    </small>
                    {profile?.bio && <small className="account-bio">{profile.bio}</small>}
                  </span>
                </div>
                {profileError && <p className="profile-state-error" role="alert">{profileError}</p>}
                <button type="button" onClick={openProfileEditor}><Settings size={16} /> Edit profile</button>
                <button type="button" onClick={() => void openPublicCreator(session?.user.id)}><Pin size={16} /> My public profile</button>
                <button type="button" onClick={() => void openMyVideos()}><Play size={16} /> My videos</button>
                <button type="button" onClick={handleSignOut} disabled={isSigningOut}>
                  <LogOut size={16} /> {isSigningOut ? 'Signing out…' : 'Sign out'}
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => setToast('Help center coming soon.')}><CircleHelp size={16} /> Help center</button>
                <p>© 2026 loop. <span>About · Guidelines · Privacy</span></p>
              </>
            )}
          </div>
        </aside>

        <main className={`feed-column${isExplore ? ' explore-column' : ''}`}>
          {isExplore ? (
            <div className="explore-header">
              <h1>Explore</h1>
              <label className="explore-search">
                <Search size={18} aria-hidden="true" />
                <input ref={searchInputRef} type="search" placeholder="Search videos and creators" aria-label="Search videos and creators" value={search} onChange={(event) => setSearch(event.target.value)} />
              </label>
            </div>
          ) : (<>
          <div className="feed-header">
            <div>
              <div className="eyebrow"><span className="eyebrow-dot" /> YOUR DAILY DOSE OF GOOD</div>
              <h1>Made for your <em>moments.</em></h1>
              <p className="feed-subtitle">A little inspiration, one scroll at a time.</p>
            </div>
            <button className="button button-dark upload-top" type="button" onClick={handleUpload}>
              <Plus size={17} /> Create
            </button>
          </div>

          <section className="stories-section" aria-label="Stories">
            <div className="section-heading">
              <div><h2>Stories</h2><span className="live-label"><span /> LIVE NOW</span></div>
              <button type="button" className="text-button" onClick={() => setToast('You are all caught up on stories.')}>See all <ArrowRight size={14} /></button>
            </div>
            <div className="stories-row">
              {storyItems.map((story) => (
                <button
                  type="button"
                  className="story"
                  key={story.id ?? story.name}
                  onClick={() => openStory(story)}
                >
                  <span className={`story-ring ${story.isNew ? 'story-ring-new' : ''}`}>
                    {story.isOwn || !story.avatar
                      ? <span className="story-add"><Plus size={22} /></span>
                      : <Avatar src={story.avatar} name={story.name} size="large" />}
                  </span>
                  <span className="story-name">{story.name}</span>
                </button>
              ))}
              {storyStatus === 'loading' && <span className="story-state">Loading stories…</span>}
              {storyStatus === 'error' && <span className="story-state">Stories are temporarily unavailable.</span>}
              {storyStatus === 'ready' && storyFeed.length === 0 && <span className="story-state">No active stories yet.</span>}
            </div>
          </section>
          </>)}

          <section className="feed-section" aria-label={isExplore ? 'Explore videos' : 'Video feed'}>
            {!isExplore && <div className="section-heading feed-section-heading">
              <div><h2>Your feed</h2><span className="feed-count">Fresh picks, just for you</span></div>
              <button type="button" className="feed-sort" onClick={() => setToast('Your feed is sorted by newest picks.')}>
                <Sparkles size={14} /> For you <ChevronDown size={14} />
              </button>
            </div>}
            <div className="filter-row" role="tablist" aria-label="Filter videos">
              {['For you', 'Short videos', 'Full length'].map((filter) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === filter}
                  className={`filter-pill ${activeFilter === filter ? 'filter-pill-active' : ''}`}
                  key={filter}
                  onClick={() => setActiveFilter(filter)}
                >
                  {filter === 'Short videos' ? <Play size={13} /> : filter === 'Full length' ? <Clapperboard size={14} /> : <Sparkles size={13} />}
                  {filter}
                </button>
              ))}
              <label className="feed-category-select">
                <span>Category</span>
                <select aria-label="Filter by category" value={activeCategory} onChange={(event) => setActiveCategory(event.target.value)}>
                  <option value="">All</option>
                  {categoryOptions.map((category) => <option value={category} key={category}>{category}</option>)}
                </select>
              </label>
            </div>

            {feedStatus === 'loading' && (
              <div className="empty-state" role="status">
                <span className="loading-spinner" />
                <h3>Loading videos</h3>
                <p>Fetching the latest public videos.</p>
              </div>
            )}
            {feedStatus === 'error' && (
              <div className="empty-state feed-error" role="alert">
                <CircleHelp size={23} />
                <h3>We couldn’t load the feed</h3>
                <p>{feedError}</p>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setFeedError('')
                    setFeedStatus('loading')
                    setFeedReload((value) => value + 1)
                  }}
                >
                  Try again
                </button>
              </div>
            )}
            {feedStatus === 'demo' && (
              <p className="preview-notice" role="status">
                Preview content only. Connect Supabase and apply the database migrations to load real videos and enable social actions.
              </p>
            )}
            {feedStatus !== 'loading' && feedStatus !== 'error' && filteredVideos.length ? (isExplore ? (
              <div className="explore-grid">
                {filteredVideos.map((video, index) => (
                  <button type="button" key={video.id} className="explore-tile" onClick={() => setActiveVideo(video)} aria-label={`Play ${video.title}, ${video.views} views${video.visibility === 'exclusive' ? ', exclusive video' : ''}`}>
                    {video.thumbnail && <img src={video.thumbnail} alt="" loading={index < 3 ? 'eager' : 'lazy'} decoding="async" fetchPriority={index === 0 ? 'high' : 'auto'} />}
                    {index % 4 === 0 && <FeedPreview video={video} enabled={previewEnabled} maxSeconds={8} />}
                    <span className="explore-tile-shade" aria-hidden="true" />
                    <span className="explore-tile-type" aria-hidden="true">{video.visibility === 'exclusive' ? <LockKeyhole size={15} /> : <Play size={15} fill="currentColor" />}</span>
                    <span className="explore-tile-meta"><Play size={12} fill="currentColor" aria-hidden="true" /> {video.views}<span className="explore-duration">{video.duration}</span></span>
                    <span className="explore-tile-title">{video.title}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="video-feed">
                {filteredVideos.map((video, index) => (
                  <article className="video-card" key={video.id}>
                    <button className="video-cover" type="button" onClick={() => setActiveVideo(video)} aria-label={`Play ${video.title}`}>
                      {video.thumbnail && <img src={video.thumbnail} alt="" loading={index > 0 ? 'lazy' : 'eager'} decoding="async" fetchPriority={index === 0 ? 'high' : 'auto'} />}
                      <FeedPreview video={video} enabled={previewEnabled} />
                      <span className="cover-gradient" />
                      <span className="video-format">{video.format === 'short' ? 'SHORT' : 'FULL VIDEO'} <span>·</span> {video.duration}</span>
                      {video.visibility === 'exclusive' && <span className="exclusive-badge"><LockKeyhole size={11} /> EXCLUSIVE</span>}
                      {creatorBadges.get(video.creatorId ?? '')?.pinnedVideoId === video.id && <span className="cover-pinned"><Pin size={11} /> Pinned</span>}
                      <span className="cover-play"><Play size={17} fill="currentColor" /></span>
                      <span className="cover-title">
                        <span className="cover-tag">{video.tag}</span>
                        <strong>{video.title}</strong>
                      </span>
                      <span className="cover-views">{video.views} views</span>
                    </button>
                    <div className="video-card-body">
                      <div className="video-creator">
                        <button
                          type="button"
                          className="creator-profile-link"
                          onClick={() => void openPublicCreator(video.creatorId)}
                          aria-label={`View ${video.creator}'s profile`}
                        >
                          <Avatar src={video.avatar} name={video.creator} />
                        </button>
                        <div className="creator-details">
                          <button
                            type="button"
                            className="creator-name creator-profile-link"
                            onClick={() => void openPublicCreator(video.creatorId)}
                          >
                            {video.creator}{isCreatorBadged(video) && <CreatorBadgeMark />}
                          </button>
                          <span className="creator-meta">{video.handle} <span>·</span> {video.createdAt ? new Date(video.createdAt).toLocaleDateString() : index === 0 ? '2 hours ago' : 'Yesterday'}</span>
                        </div>
                        {!video.isDemo && video.creatorId !== session?.user.id && (
                          <button
                            className={`creator-follow ${followingIds.has(video.creatorId ?? '') ? 'creator-follow-active' : ''}`}
                            type="button"
                            onClick={() => handleToggleFollow(video)}
                            disabled={Boolean(pendingActions[`follow:${video.creatorId}`])}
                          >
                            {followingIds.has(video.creatorId ?? '') ? 'Following' : 'Follow'}
                          </button>
                        )}
                        <button className="more-button" type="button" aria-label="Report video" onClick={() => openVideoReport(video)}>
                          <MoreHorizontal size={20} />
                        </button>
                      </div>
                      <p className="video-description">{video.description}</p>
                      <div className="video-actions">
                        <button
                          type="button"
                          className={video.likedByMe ? 'action-active' : ''}
                          onClick={() => void handleToggleLike(video)}
                          aria-label={video.likedByMe ? 'Unlike video' : 'Like video'}
                          aria-pressed={Boolean(video.likedByMe)}
                          disabled={Boolean(pendingActions[`like:${video.id}`])}
                        >
                          <Heart size={17} fill={video.likedByMe ? 'currentColor' : 'none'} /><span>{video.likes}</span>
                        </button>
                        <button type="button" onClick={() => openComments(video)} aria-label="View comments">
                          <MessageCircle size={17} /><span>{video.comments}</span>
                        </button>
                        <button
                          type="button"
                          className={video.savedByMe ? 'action-active' : ''}
                          onClick={() => void handleToggleSave(video)}
                          aria-label={video.savedByMe ? 'Remove saved video' : 'Save video'}
                          aria-pressed={Boolean(video.savedByMe)}
                          disabled={Boolean(pendingActions[`save:${video.id}`])}
                        >
                          <Bookmark size={17} fill={video.savedByMe ? 'currentColor' : 'none'} />
                        </button>
                        {video.visibility === 'exclusive' && (
                          <button
                            type="button"
                            className="buy-video-button"
                            onClick={() => void handlePurchase(video)}
                            disabled={purchasePendingId === video.id || video.purchasedByMe || purchasedVideoIds.has(video.id)}
                          >
                            {video.purchasedByMe || purchasedVideoIds.has(video.id)
                              ? 'Owned'
                              : purchasePendingId === video.id
                                ? 'Opening…'
                                : signedIn
                                  ? `Unlock ${formatPrice(video.priceMinor)}`
                                  : `Sign in to unlock · ${formatPrice(video.priceMinor)}`}
                          </button>
                        )}
                        {!video.isDemo && <button type="button" onClick={() => setShareTarget(video)} aria-label="Share video"><Share2 size={17} /></button>}
                        <span className="action-spacer" />
                        <button type="button" className="watch-button" onClick={() => setActiveVideo(video)}>Watch <ArrowRight size={14} /></button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )) : feedStatus === 'ready' ? (
              <div className="empty-state">
                <Search size={23} />
                <h3>{feedVideos.length ? 'No videos found' : 'No videos yet'}</h3>
                <p>{feedVideos.length ? 'Try a different search or category.' : 'Public videos will show up here once creators share them.'}</p>
                {feedVideos.length > 0 && <button type="button" className="text-button" onClick={() => { setSearch(''); setActiveFilter('For you'); setActiveCategory('') }}>Clear filters</button>}
              </div>
            ) : null}
            {feedStatus === 'ready' && feedHasMore && (
              <div ref={feedSentinelRef} className="feed-sentinel" aria-hidden="true" />
            )}
            {feedStatus === 'ready' && feedHasMore && (
              <button className="load-more-button" type="button" onClick={() => void loadMoreVideos()} disabled={isLoadingMore}>
                {isLoadingMore ? 'Loading more videos…' : 'Load more videos'}
              </button>
            )}
            {feedStatus === 'ready' && !feedHasMore && feedVideos.length > 0 && <div className="end-of-feed"><span /> You’re all caught up <span /></div>}
          </section>
        </main>

        {!isExplore && <aside className="right-rail">
          <div className="rail-card welcome-card">
            <div className="welcome-orbit"><Play size={16} fill="currentColor" /></div>
            <div className="welcome-copy">
              <span>YOUR SPACE, YOUR PACE</span>
              <h3>Good things<br />are in the loop.</h3>
              <p>Find your people. Share your point of view. Make it yours.</p>
            </div>
            <button className="button button-white" type="button" onClick={() => void openCreatorStudio()}>
              {signedIn ? 'Creator studio' : 'Join the community'} <ArrowRight size={15} />
            </button>
            <div className="welcome-decoration decoration-one" />
            <div className="welcome-decoration decoration-two" />
          </div>

          <div className="rail-card trending-card">
            <div className="rail-title-row"><h3>Popular categories</h3><span><Sparkles size={13} /> IN FEED</span></div>
            {popularCategories.length ? popularCategories.map((trend, index) => (
              <button className="trend-item" type="button" key={trend.name} onClick={() => setSearch(trend.name)}>
                <span className={`trend-number trend-${['mint', 'lavender', 'peach'][index % 3]}`}>0{index + 1}</span>
                <span><strong>{trend.name}</strong><small>{compactCount(trend.views)} views · {trend.videos} videos</small></span>
                <ArrowDown className="trend-arrow" size={15} />
              </button>
            )) : (
              <p className="creator-empty">Category trends will appear as videos are published.</p>
            )}
            <button className="text-button all-trends" type="button" onClick={() => handleNavigation('Explore')}>Explore all trends <ArrowRight size={14} /></button>
          </div>

          <div className="rail-card long-video-card">
            <div className="rail-title-row"><h3>Settle in</h3><button type="button" onClick={() => setActiveFilter('Full length')}>See all <ArrowRight size={13} /></button></div>
            {featuredLongVideo ? (
              <>
                <button className="long-video-preview" type="button" onClick={() => setActiveVideo(featuredLongVideo)}>
                  {featuredLongVideo.thumbnail && <img src={featuredLongVideo.thumbnail} alt="" />}
                  <span className="long-video-play"><Play size={14} fill="currentColor" /></span>
                  <span className="long-video-time">{featuredLongVideo.duration}</span>
                </button>
                <div className="long-video-info"><strong>{featuredLongVideo.title}</strong><span>with {featuredLongVideo.creator} · {featuredLongVideo.views} views</span></div>
              </>
            ) : (
              <p className="creator-empty">Full-length videos will appear here.</p>
            )}
          </div>

          <div className="rail-footer">
            <p>Made for moments that move you.</p>
            <span>About · Community · Privacy · Terms</span>
            <span>© 2026 loop. All rights reserved.</span>
          </div>
        </aside>}
      </div>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <button type="button" onClick={() => handleNavigation('For you')} className={activeNav === 'For you' ? 'mobile-nav-active' : ''}><House size={20} /><span>Home</span></button>
        <button type="button" onClick={() => handleNavigation('Explore')} className={activeNav === 'Explore' ? 'mobile-nav-active' : ''}><Compass size={20} /><span>Explore</span></button>
        <button type="button" className="mobile-create" onClick={handleUpload} aria-label="Create"><Plus size={22} /></button>
        <button type="button" onClick={() => { if (requireSignIn()) setChat({}) }}><MessageCircle size={20} /><span>Messages</span></button>
        <button type="button" onClick={openProfileEditor}><span className="mobile-profile-placeholder">?</span><span>Profile</span></button>
      </nav>

      {authOpen && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setAuthOpen(false)}>
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <button className="modal-close" type="button" onClick={() => setAuthOpen(false)} aria-label="Close sign-in"><X size={19} /></button>
            <div className="auth-mark"><Play size={17} fill="currentColor" /></div>
            <span className="auth-kicker">WELCOME TO LOOP</span>
            <h2 id="auth-title">Your next favorite<br />thing is just ahead.</h2>
            <p className="auth-description">Sign in to follow creators, save videos, and share your own moments.</p>
            {!supabase && (
              <p className="auth-message auth-message-error" role="alert">
                Supabase is not configured. {supabaseConfigError} Add the project URL and public anon key to `.env.local`, then restart the dev server. Never add a service-role key here.
              </p>
            )}
            {authStep === 'email' ? (
              <form onSubmit={handleSignIn}>
                <label htmlFor="auth-email">Email address</label>
                <input
                  autoFocus
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  required
                  value={authEmail}
                  onChange={(event) => setAuthEmail(event.target.value)}
                />
                <button className="button button-dark auth-submit" type="submit" disabled={isSendingLink || !supabase}>
                  {isSendingLink ? 'Sending code...' : 'Email me a code'} <ArrowRight size={16} />
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp}>
                <div className="otp-email-row">
                  <span>{authEmail}</span>
                  <button type="button" onClick={changeAuthEmail}>Change</button>
                </div>
                <label htmlFor="auth-otp">Verification code</label>
                <input
                  autoFocus
                  id="auth-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6,8}"
                  maxLength={8}
                  placeholder="Enter your email code"
                  required
                  value={authToken}
                  onChange={(event) => setAuthToken(event.target.value.replace(/\D/g, '').slice(0, 8))}
                />
                <button className="button button-dark auth-submit" type="submit" disabled={isVerifyingOtp || !supabase}>
                  {isVerifyingOtp ? 'Verifying code...' : 'Verify and sign in'} <ArrowRight size={16} />
                </button>
                <div className="otp-actions">
                  <button className="resend-code" type="button" onClick={handleResendOtp} disabled={isSendingLink}>
                    {isSendingLink ? 'Sending…' : 'Resend code'}
                  </button>
                  <button className="resend-code" type="button" onClick={changeAuthEmail}>Change email</button>
                </div>
              </form>
            )}
            {authMessage && <p className={`auth-message ${authError ? 'auth-message-error' : ''}`} role={authError ? 'alert' : 'status'}>{authMessage}</p>}
            <p className="auth-terms">By continuing, you agree to our <button type="button" onClick={() => setToast('Terms of service coming soon.')}>Terms</button> and <button type="button" onClick={() => setToast('Privacy policy coming soon.')}>Privacy Policy</button>.</p>
            <div className="auth-divider"><span />Your feed is yours<span /></div>
            <p className="auth-note"><LockKeyhole size={13} /> Secure, passwordless sign-in powered by Supabase.</p>
          </section>
        </div>
      )}

      {profileEditorOpen && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setProfileEditorOpen(false)}>
          <section className="auth-modal profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title">
            <button className="modal-close" type="button" onClick={() => setProfileEditorOpen(false)} aria-label="Close profile editor"><X size={19} /></button>
            <span className="auth-kicker">YOUR PROFILE</span>
            <h2 id="profile-title">Make it yours.</h2>
            <p className="auth-description">Your profile helps people recognize you around loop.</p>
            <form onSubmit={handleProfileSave}>
              <label htmlFor="profile-display-name">Display name</label>
              <input
                autoFocus
                id="profile-display-name"
                maxLength={80}
                required
                value={profileForm.display_name}
                onChange={(event) => setProfileForm({ ...profileForm, display_name: event.target.value })}
              />
              <label htmlFor="profile-username">Username</label>
              <input
                id="profile-username"
                maxLength={32}
                minLength={3}
                required
                value={profileForm.username}
                onChange={(event) => setProfileForm({ ...profileForm, username: event.target.value })}
              />
              <label htmlFor="profile-avatar">Avatar URL <span className="optional-label">optional · HTTPS</span></label>
              <input
                id="profile-avatar"
                type="url"
                placeholder="https://example.com/avatar.jpg"
                value={profileForm.avatar_url}
                onChange={(event) => setProfileForm({ ...profileForm, avatar_url: event.target.value })}
              />
              <label htmlFor="profile-bio">Bio <span className="optional-label">optional · {profileForm.bio.length}/160</span></label>
              <textarea
                id="profile-bio"
                maxLength={160}
                rows={3}
                value={profileForm.bio}
                onChange={(event) => setProfileForm({ ...profileForm, bio: event.target.value })}
              />
              <button className="button button-dark auth-submit" type="submit" disabled={isSavingProfile}>
                {isSavingProfile ? 'Saving profile...' : 'Save profile'} <Check size={16} />
              </button>
            </form>
            {profileFormError && <p className="auth-message auth-message-error" role="alert">{profileFormError}</p>}
          </section>
        </div>
      )}

      {myVideosOpen && (
        <div className="overlay" onMouseDown={event => event.target === event.currentTarget && closeMyVideos()}>
          <section className="auth-modal creator-dashboard-modal" role="dialog" aria-modal="true" aria-labelledby="my-videos-title">
            <button className="modal-close" type="button" onClick={closeMyVideos} aria-label="Close my videos"><X size={19} /></button>
            <h2 id="my-videos-title">My videos</h2>
            <p className="auth-description">Your uploads and their current processing status.</p>
            <button className="button" type="button" disabled={myVideosLoading} onClick={() => void openMyVideos()}>Refresh status</button>
            {myVideosError && <p className="auth-message auth-message-error" role="alert">{myVideosError}</p>}
            {myVideosLoading && <p className="comments-state" role="status">Loading videos…</p>}
            {!myVideosLoading && !myVideosError && myVideos.length === 0 && <p className="comments-state">You haven’t uploaded any videos yet.</p>}
            <ul className="my-video-list">
              {myVideos.map(item => (
                <li key={item.id}>
                  <div className="my-video-info">
                    <strong>{item.title}</strong>
                    <small>{formatDuration(item.durationSeconds)} · {item.visibility === 'exclusive' ? 'Exclusive' : 'Public'} · {new Date(item.createdAt).toLocaleDateString()}</small>
                    <span className={`my-video-status my-video-status-${item.stage}`}>{({ uploading: 'Uploading', preparing: 'Preparing', queued: 'Waiting in queue', processing: 'Processing', ready: 'Published', failed: 'Failed', review: 'Under review' })[item.stage]}</span>
                  </div>
                  <div className="my-video-actions">
                    {item.stage === 'ready' && <button type="button" className="button" onClick={() => void playLibraryVideo(item)} aria-label={`Play ${item.title}`}><Play size={15} /> View</button>}
                    <button type="button" className="button" disabled={Boolean(removingVideoId) || item.stage === 'processing' || item.stage === 'review'} onClick={() => void removeLibraryVideo(item)} aria-label={`Delete ${item.title}`}><Trash2 size={15} />{removingVideoId === item.id ? 'Removing…' : 'Delete'}</button>
                  </div>
                </li>
              ))}
            </ul>
            {myVideosHasMore && <button type="button" className="button" disabled={myVideosLoading} onClick={() => void openMyVideos(true)}>Load more</button>}
          </section>
        </div>
      )}

      {creatorDashboardOpen && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setCreatorDashboardOpen(false)}>
          <section className="auth-modal creator-dashboard-modal" role="dialog" aria-modal="true" aria-labelledby="creator-dashboard-title">
            <button className="modal-close" type="button" onClick={() => setCreatorDashboardOpen(false)} aria-label="Close creator studio"><X size={19} /></button>
            <span className="auth-kicker">CREATOR STUDIO</span>
            <h2 id="creator-dashboard-title">Your work, in view.</h2>
            <p className="auth-description">Verified uploads, views, purchases, and earnings from your creator account.</p>
            {creatorDashboardStatus === 'loading' && <p className="creator-dashboard-state" role="status">Loading your creator data…</p>}
            {creatorDashboardStatus === 'error' && (
              <div className="creator-dashboard-state creator-dashboard-error" role="alert">
                <p>{creatorDashboardError}</p>
                <button className="text-button" type="button" onClick={() => void openCreatorStudio()}>Try again</button>
              </div>
            )}
            {creatorDashboardStatus === 'ready' && creatorDashboardStats && (
              <>
                <div className="creator-dashboard-grid">
                  <div><span>Total uploads</span><strong>{compactCount(creatorDashboardStats.totalUploads)}</strong></div>
                  <div><span>Public · exclusive</span><strong>{creatorDashboardStats.publicVideos} · {creatorDashboardStats.exclusiveVideos}</strong></div>
                  <div><span>Video views</span><strong>{compactCount(creatorDashboardStats.totalViews)}</strong></div>
                  <div><span>Purchases</span><strong>{compactCount(creatorDashboardStats.purchases)}</strong></div>
                  <div><span>Gross sales</span><strong>{formatPrice(creatorDashboardStats.grossSalesMinor)}</strong></div>
                  <div><span>Platform fees</span><strong>{formatPrice(creatorDashboardStats.platformFeesMinor)}</strong></div>
                  <div><span>Refunds</span><strong>{formatPrice(creatorDashboardStats.refundsMinor)}</strong></div>
                  <div><span>Net earnings</span><strong>{formatPrice(creatorDashboardStats.netEarningsMinor)}</strong></div>
                  <div><span>Available balance</span><strong>{formatPrice(creatorDashboardStats.availableBalanceMinor)}</strong></div>
                  <div><span>Pending payout</span><strong>{formatPrice(creatorDashboardStats.pendingPayoutMinor)}</strong></div>
                </div>
                <section className="creator-payout-history" aria-labelledby="payout-history-title">
                  <h3 id="payout-history-title">Payout history</h3>
                  {creatorPayouts.length === 0 ? (
                    <p>No payout requests yet.</p>
                  ) : (
                    <ul>
                      {creatorPayouts.map((payout) => (
                        <li key={payout.id}>
                          <span>{formatPrice(payout.amountMinor)} · {payout.status}</span>
                          <time dateTime={payout.createdAt}>{new Date(payout.createdAt).toLocaleDateString()}</time>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <p className="creator-payout-notice" role="note">
                  Payout requests are unavailable until a verified payout destination and provider transfer workflow are configured. No payout is reported as completed.
                </p>
              </>
            )}
          </section>
        </div>
      )}

      {uploadModalOpen && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && !isUploading && setUploadModalOpen(false)}>
          <section className="auth-modal upload-modal" role="dialog" aria-modal="true" aria-labelledby="upload-title">
            <button className="modal-close" type="button" onClick={() => setUploadModalOpen(false)} aria-label="Close upload" disabled={isUploading}><X size={19} /></button>
            <span className="auth-kicker">CREATE VIDEO</span>
            <h2 id="upload-title">Share a moment.</h2>
            <p className="auth-description">Upload goes to private R2 in resumable parts. The server validates, compresses, and prepares HLS before publishing.</p>
            <form onSubmit={(event) => void handleVideoUpload(event)}>
              <label htmlFor="video-file">Video file</label>
              <input
                id="video-file"
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/x-matroska"
                required
                disabled={isUploading}
                onChange={handleVideoFileChange}
              />
              {uploadDuration > 0 && <span className="upload-hint">Detected duration: {formatDuration(uploadDuration)}</span>}
              <label htmlFor="video-title">Title</label>
              <input id="video-title" maxLength={120} required value={uploadTitle} onChange={(event) => setUploadTitle(event.target.value)} />
              <label htmlFor="video-description">Description <span className="optional-label">optional</span></label>
              <textarea id="video-description" maxLength={2000} rows={3} value={uploadDescription} onChange={(event) => setUploadDescription(event.target.value)} />
              <label htmlFor="video-category">Category</label>
              <input id="video-category" maxLength={48} required value={uploadCategory} onChange={(event) => setUploadCategory(event.target.value)} />
              <div className="upload-form-row">
                <label htmlFor="video-format">Format</label>
                <select id="video-format" value={uploadFormat} onChange={(event) => setUploadFormat(event.target.value as 'short' | 'long')}>
                  <option value="short">Short · 1–120 sec</option>
                  <option value="long">Full length · up to 30 min</option>
                </select>
              </div>
              <div className="upload-form-row">
                <label htmlFor="video-visibility">Visibility</label>
                <select id="video-visibility" value={uploadVisibility} onChange={(event) => setUploadVisibility(event.target.value as 'public' | 'exclusive')}>
                  <option value="public">Public</option>
                  <option value="exclusive">Exclusive · paid</option>
                </select>
              </div>
              {uploadVisibility === 'exclusive' && (
                <>
                  <label htmlFor="video-preview-seconds">Preview length <span className="optional-label">seconds · 1–120</span></label>
                  <input
                    id="video-preview-seconds"
                    type="number"
                    min="1"
                    max={Math.min(uploadDuration || 120, 120)}
                    step="1"
                    required
                    value={uploadPreviewSeconds}
                    onChange={(event) => setUploadPreviewSeconds(event.target.value)}
                  />
                  <label htmlFor="video-price">Price <span className="optional-label">INR</span></label>
                  <input id="video-price" type="number" min="1" max="1000000" step="0.01" value={uploadPrice} onChange={(event) => setUploadPrice(event.target.value)} required />
                  <p className="upload-hint">A short preview remains public. Payment and full-playback access are verified server-side.</p>
                </>
              )}
              <label className="upload-declaration"><input type="checkbox" required checked={uploadDeclaration} disabled={isUploading} onChange={event => setUploadDeclaration(event.target.checked)} /><span>I am 18 or older, have permission to share this content from everyone depicted, and confirm it contains no sexually explicit, exploitative, non-consensual or illegal material.</span></label>
              {uploadProgress > 0 && <progress className="upload-progress" max={100} value={uploadProgress} aria-label="Upload progress" />}
              {uploadMessage && <p className={`auth-message ${uploadMessageError ? 'auth-message-error' : ''}`} role={uploadMessageError ? 'alert' : 'status'}>{uploadMessage}</p>}
              {isUploading && (
                <button
                  className="upload-cancel-button"
                  type="button"
                  disabled={!uploadCanCancel || isCancellingUpload}
                  onClick={cancelVideoUpload}
                >
                  {isCancellingUpload ? 'Cancelling upload…' : uploadCanCancel ? 'Cancel upload' : 'Preparing cancellation…'}
                </button>
              )}
              <button className="button button-dark auth-submit" type="submit" disabled={isUploading || !selectedUploadFile || !uploadDeclaration}>
                {isUploading ? `Uploading ${uploadProgress}%…` : 'Upload video'} <Upload size={16} />
              </button>
            </form>
          </section>
        </div>
      )}

      {storyUploadOpen && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && !isUploadingStory && setStoryUploadOpen(false)}>
          <section className="auth-modal upload-modal story-upload-modal" role="dialog" aria-modal="true" aria-labelledby="story-upload-title">
            <button className="modal-close" type="button" onClick={() => setStoryUploadOpen(false)} aria-label="Close story upload" disabled={isUploadingStory}><X size={19} /></button>
            <span className="auth-kicker">YOUR STORY · 24 HOURS</span>
            <h2 id="story-upload-title">A little update.</h2>
            <p className="auth-description">Share a JPEG, PNG, or WebP image up to 10 MB. Stories are private in R2 and expire after 24 hours.</p>
            <form onSubmit={(event) => void handleStoryUpload(event)}>
              <label htmlFor="story-file">Story image</label>
              <input
                id="story-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                required
                disabled={isUploadingStory}
                onChange={(event) => { setStoryDeclaration(false); setSelectedStoryFile(event.target.files?.[0] ?? null) }}
              />
              <label className="upload-declaration"><input type="checkbox" required checked={storyDeclaration} disabled={isUploadingStory} onChange={event => setStoryDeclaration(event.target.checked)} /><span>I am 18 or older, have permission to share this content from everyone depicted, and confirm it contains no sexually explicit, exploitative, non-consensual or illegal material.</span></label>
              {storyUploadError && <p className="auth-message auth-message-error" role="alert">{storyUploadError}</p>}
              <button className="button button-dark auth-submit" type="submit" disabled={isUploadingStory || !selectedStoryFile || !storyDeclaration}>
                {isUploadingStory ? 'Sharing story…' : 'Share story'} <ArrowRight size={16} />
              </button>
            </form>
          </section>
        </div>
      )}

      {publicCreatorStatus !== 'idle' && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && closePublicCreator()}>
          <section className="auth-modal creator-profile-modal" role="dialog" aria-modal="true" aria-labelledby="creator-profile-title">
            <button className="modal-close" type="button" onClick={closePublicCreator} aria-label="Close creator profile"><X size={19} /></button>
            {publicCreatorStatus === 'loading' && <p className="comments-state">Loading creator…</p>}
            {publicCreatorStatus === 'error' && <p className="auth-message auth-message-error" role="alert">{publicCreatorError}</p>}
            {publicCreatorStatus === 'ready' && publicCreator && (
              <>
                <Avatar src={publicCreator.avatarUrl} name={publicCreator.displayName || publicCreator.username} size="large" />
                <span className="auth-kicker">CREATOR PROFILE</span>
                <h2 id="creator-profile-title">{publicCreator.displayName || publicCreator.username}{badgeActive(creatorBadges.get(publicCreator.id)?.verifiedUntil, badgeNow) && <CreatorBadgeMark />}</h2>
                <p className="creator-profile-username">@{publicCreator.username}</p>
                {publicCreator.bio && <p className="creator-profile-bio">{publicCreator.bio}</p>}
                {publicCreator.id !== session?.user.id && <button className="button" type="button" onClick={() => { if (requireSignIn()) { setChat({ recipient: publicCreator.id }); setPublicCreatorStatus('idle') } }}>Message</button>}
                {publicCreator.id !== session?.user.id && (
                  <button
                    type="button"
                    className="button button-dark creator-profile-follow"
                    onClick={() => {
                      const video = profileVideos[0] ?? profilePinned ?? feedVideos.find((item) => item.creatorId === publicCreator.id)
                      if (video) void handleToggleFollow(video)
                    }}
                  >
                    {followingIds.has(publicCreator.id) ? 'Following' : 'Follow'}
                  </button>
                )}
                <div className="creator-profile-videos">
                  {[...(profilePinned ? [profilePinned] : []), ...profileVideos.filter(video => video.id !== profilePinned?.id)].map((video) => (
                    <div className="creator-profile-video" key={video.id}>
                      <button type="button" onClick={() => { closePublicCreator(); setActiveVideo(video) }}>
                        {video.thumbnail && <img src={video.thumbnail} alt="" loading="lazy" />}
                        {publicCreator.pinnedVideoId === video.id && <span className="creator-profile-pinned"><Pin size={12} /> Pinned</span>}
                        <span>{video.title}</span>
                      </button>
                      {publicCreator.id === session?.user.id && <button type="button" className="profile-pin-button" disabled={pinPending} onClick={() => void handleTogglePin(video)}>
                        {publicCreator.pinnedVideoId === video.id ? <><PinOff size={13} /> Unpin</> : <><Pin size={13} /> Pin</>}
                      </button>}
                    </div>
                  ))}
                </div>
                {!profileVideos.length && !profilePinned && <p className="comments-state">No published videos yet.</p>}
                {profileHasMore && <button type="button" className="button" disabled={profileVideosLoading} onClick={() => void loadMoreCreatorVideos()}>{profileVideosLoading ? 'Loading…' : 'Load more videos'}</button>}
              </>
            )}
          </section>
        </div>
      )}

      {activeCommentsVideo && (
        <div className="overlay comments-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeComments()}>
          <section className="comments-modal" role="dialog" aria-modal="true" aria-labelledby="comments-title">
            <header className="comments-header">
              <div>
                <span className="auth-kicker">COMMUNITY</span>
                <h2 id="comments-title">Comments</h2>
                <p>{activeCommentsVideo.title}</p>
              </div>
              <button className="modal-close" type="button" onClick={closeComments} aria-label="Close comments"><X size={19} /></button>
            </header>
            <div className="comments-list" aria-live="polite">
              {commentsStatus === 'loading' && <p className="comments-state">Loading comments…</p>}
              {commentsStatus === 'error' && <p className="comments-state comments-error" role="alert">{commentsError}</p>}
              {commentsStatus === 'unavailable' && (
                <p className="comments-state">Comments for preview content are not connected to the database.</p>
              )}
              {commentsStatus === 'ready' && comments.length === 0 && (
                <p className="comments-state">No comments yet. Start the conversation.</p>
              )}
              {comments.map((comment) => (
                <article className={`comment-item ${comment.parentCommentId ? 'comment-item-reply' : ''}`} key={comment.id}>
                  <Avatar src={comment.avatarUrl} name={comment.displayName || comment.username} size="small" />
                  <div className="comment-copy">
                    <div className="comment-meta">
                      <strong>{comment.displayName || comment.username}</strong>
                      <span>@{comment.username}</span>
                    </div>
                    <p>{comment.body}</p>
                    <button
                      className="comment-reply-button"
                      type="button"
                      onClick={() => {
                        if (requireSignIn()) setReplyingTo(comment)
                      }}
                    >
                      Reply
                    </button>
                    {!activeCommentsVideo.isDemo && session?.user.id && (comment.authorId === session.user.id || activeCommentsVideo.creatorId === session.user.id) && (
                      <button className="comment-reply-button" type="button" disabled={Boolean(deletingCommentId)} onClick={() => void handleDeleteComment(comment)}>
                        {deletingCommentId === comment.id ? 'Deleting…' : 'Delete'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            <form className="comment-form" onSubmit={(event) => void handleCommentSubmit(event)}>
              {replyingTo && (
                <div className="comment-reply-context">
                  <span>Replying to @{replyingTo.username}</span>
                  <button type="button" onClick={() => setReplyingTo(null)}>Cancel</button>
                </div>
              )}
              <textarea
                aria-label="Write a comment"
                maxLength={500}
                placeholder={replyingTo ? `Reply to @${replyingTo.username}…` : signedIn ? 'Add to the conversation…' : 'Log in to join the conversation…'}
                rows={2}
                value={commentDraft}
                onChange={(event) => setCommentDraft(event.target.value)}
              />
              <button className="button button-dark" type="submit" disabled={isPostingComment || !commentDraft.trim()}>
                {isPostingComment ? 'Posting…' : 'Post'}
              </button>
            </form>
            {commentsError && commentsStatus !== 'error' && <p className="comment-form-error" role="alert">{commentsError}</p>}
          </section>
        </div>
      )}

      {reportingVideo && (
        <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && !isSubmittingReport && setReportingVideo(null)}>
          <section className="auth-modal report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title">
            <button className="modal-close" type="button" onClick={() => setReportingVideo(null)} aria-label="Close report" disabled={isSubmittingReport}><X size={19} /></button>
            <span className="auth-kicker">COMMUNITY SAFETY</span>
            <h2 id="report-title">Report this video.</h2>
            <p className="auth-description">Tell us why “{reportingVideo.title}” should be reviewed.</p>
            <form onSubmit={(event) => void handleReportSubmit(event)}>
              <label htmlFor="report-category">Reason</label>
              <select id="report-category" value={reportCategory} onChange={(event) => setReportCategory(event.target.value as ReportCategory)}>
                <option value="spam">Spam</option>
                <option value="harassment">Harassment</option>
                <option value="copyright">Copyright</option>
                <option value="unsafe">Unsafe content</option>
                <option value="nonconsensual">Non-consensual or unauthorized intimate content</option>
                <option value="minor_safety">Child safety concern</option>
                <option value="sexual_content">Sexually explicit content</option>
                <option value="other">Other</option>
              </select>
              <label htmlFor="report-details">Details <span className="optional-label">optional · up to 1,000 characters</span></label>
              <textarea
                id="report-details"
                maxLength={1000}
                rows={4}
                value={reportDetails}
                onChange={(event) => setReportDetails(event.target.value)}
              />
              {reportError && <p className="auth-message auth-message-error" role="alert">{reportError}</p>}
              <button className="button button-dark auth-submit" type="submit" disabled={isSubmittingReport}>
                {isSubmittingReport ? 'Submitting…' : 'Submit report'} <ArrowRight size={16} />
              </button>
              <button className="report-cancel" type="button" onClick={() => setReportingVideo(null)} disabled={isSubmittingReport}>Cancel</button>
            </form>
          </section>
        </div>
      )}

      {activeStory && (
        <div className="overlay story-overlay" onMouseDown={(event) => event.target === event.currentTarget && setActiveStory(null)}>
          <button className="modal-close story-close" type="button" onClick={() => setActiveStory(null)} aria-label="Close story"><X size={21} /></button>
          {storyFeed.findIndex((story) => story.id === activeStory.id) > 0 && (
            <button className="story-nav-button story-nav-previous" type="button" onClick={() => navigateStory(-1)} aria-label="Previous story">
              <ChevronLeft size={22} />
            </button>
          )}
          <div className="story-viewer">
            {activeStory.image && !storyImageError && activeStory.mediaType === 'video' ? (
              <video className="story-media" src={activeStory.image} autoPlay muted playsInline controls onError={() => setStoryImageError(true)} />
            ) : activeStory.image && !storyImageError ? (
              <img className="story-media" src={activeStory.image} alt={`${activeStory.name}'s story`} onError={() => setStoryImageError(true)} />
            ) : (
              <p className="story-media-error" role="alert">
                {activeStory.isDemo ? 'Preview story media is unavailable.' : 'Story media could not be loaded. Try again later.'}
              </p>
            )}
            <div className="story-progress"><span /></div>
            <div className="story-viewer-user"><Avatar src={activeStory.avatar} name={activeStory.name} size="small" /><strong>{activeStory.name}</strong><span>3h</span></div>
            <div className="story-viewer-actions">
              <button type="button" onClick={() => handleProtectedAction('Story replies')}><MessageCircle size={17} /> Reply</button>
              {activeStory.creatorId === session?.user.id ? (
                <button type="button" aria-label="Delete your story" onClick={() => void handleStoryDelete(activeStory)}>
                  <Trash2 size={17} /> Delete
                </button>
              ) : (
                <button type="button" aria-label="More story actions" onClick={() => handleProtectedAction('Story options')}><MoreHorizontal size={20} /></button>
              )}
            </div>
          </div>
          {storyFeed.findIndex((story) => story.id === activeStory.id) < storyFeed.length - 1 && (
            <button className="story-nav-button story-nav-next" type="button" onClick={() => navigateStory(1)} aria-label="Next story">
              <ChevronRight size={22} />
            </button>
          )}
        </div>
      )}

      {shareTarget && (
        <div className="overlay" onMouseDown={event => { if (event.target === event.currentTarget) setShareTarget(null) }}>
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="share-title">
            <button className="modal-close" type="button" onClick={() => setShareTarget(null)} aria-label="Close share"><X size={19} /></button>
            <h2 id="share-title">Share this video</h2>
            <p className="auth-description">{shareTarget.title}</p>
            <div className="share-options">
              <input aria-label="Video link" readOnly value={shareUrl(shareTarget)} onFocus={event => event.target.select()} />
              {typeof navigator.share === 'function' && <button className="button button-dark auth-submit" type="button" onClick={() => void nativeShare(shareTarget)}>Share…</button>}
              <a className="button auth-submit" href={'https://wa.me/?text=' + encodeURIComponent(shareUrl(shareTarget))} target="_blank" rel="noopener noreferrer">WhatsApp</a>
              <a className="button auth-submit" href={'https://t.me/share/url?url=' + encodeURIComponent(shareUrl(shareTarget))} target="_blank" rel="noopener noreferrer">Telegram</a>
              <button className="button auth-submit" type="button" onClick={() => void copyShare(shareTarget)}>Copy link</button>
              <button className="button auth-submit" type="button" onClick={() => { if (requireSignIn()) { setChat({ sharedUrl: shareUrl(shareTarget) }); setShareTarget(null) } }}>Send in Loop</button>
            </div>
            <p className="auth-note">Exclusive videos retain their access restrictions.</p>
          </section>
        </div>
      )}

      {chat && session?.user.id && <Suspense fallback={<div className="overlay" role="status"><div className="empty-state chat-loading"><span className="loading-spinner" /> Loading messages… <button type="button" className="text-button" onClick={() => setChat(null)}>Close</button></div></div>}><Chat userId={session.user.id} recipient={chat.recipient} sharedUrl={chat.sharedUrl} onClose={() => setChat(null)} /></Suspense>}

      {activeVideo && (
        <VideoPlayer
          key={activeVideo.id}
          video={activeVideo}
          creatorBadged={isCreatorBadged(activeVideo)}
          onClose={() => setActiveVideo(null)}
          onPurchase={(video) => void handlePurchase(video)}
          purchasePending={purchasePendingId === activeVideo.id}
          purchased={Boolean(activeVideo.purchasedByMe || purchasedVideoIds.has(activeVideo.id))}
          signedIn={signedIn}
          canEditPoster={!activeVideo.isDemo && Boolean(session?.user.id && activeVideo.creatorId === session.user.id)}
          onPosterUpdated={(videoId, version) => {
            setFeedVideos(current => current.map(video => video.id === videoId ? { ...video, thumbnail: `${video.thumbnail.split('?')[0]}?v=${encodeURIComponent(version)}` } : video))
          }}
          onPreviewUpdated={(videoId, seconds) => {
            setFeedVideos(current => current.map(video => video.id === videoId ? { ...video, previewSeconds: seconds } : video))
          }}
          onWatchPosition={(positionSeconds, completed) => void handleWatchPosition(activeVideo, positionSeconds, completed)}
        />
      )}

      {toast && <div className="toast" role="status"><span className="toast-check"><Check size={14} /></span>{toast}<button type="button" onClick={() => setToast('')} aria-label="Dismiss notification"><X size={14} /></button></div>}
    </div>
  )
}

export default App

