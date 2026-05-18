import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

export interface PlayerTrack {
  songId: number
  title: string
  artist: string
  coverUrl: string
  mediaUrl: string
}

const API_BASE = import.meta.env.VITE_API_BASE_URL?.replace(/\/api$/, '') || 'https://localhost:5001'

export const usePlayerStore = defineStore('player', () => {
  const audio = new Audio()
  audio.preload = 'auto'

  const queue = ref<PlayerTrack[]>([])
  const currentIndex = ref(-1)
  const isPlaying = ref(false)
  const currentTime = ref(0)
  const duration = ref(0)
  const volume = ref(80)

  // Server sync state
  const serverQueueId = ref(-1)
  let onSongEnded: (() => void) | null = null
  let onTogglePause: ((isPaused: boolean) => void) | null = null

  const currentTrack = computed(() =>
    currentIndex.value >= 0 && currentIndex.value < queue.value.length
      ? queue.value[currentIndex.value]
      : null
  )

  const hasTrack = computed(() => currentTrack.value !== null)

  // Sync audio events
  audio.addEventListener('timeupdate', () => {
    currentTime.value = audio.currentTime
  })
  audio.addEventListener('loadedmetadata', () => {
    duration.value = audio.duration
  })
  audio.addEventListener('play', () => {
    isPlaying.value = true
  })
  audio.addEventListener('pause', () => {
    isPlaying.value = false
  })
  audio.addEventListener('ended', () => {
    if (onSongEnded) {
      onSongEnded()
    } else {
      playNext()
    }
  })
  audio.addEventListener('error', () => {
    if (onSongEnded) {
      onSongEnded()
    } else {
      playNext()
    }
  })

  // Set initial volume
  audio.volume = volume.value / 100

  function _loadTrack(index: number) {
    const track = queue.value[index]
    if (!track) return
    currentIndex.value = index
    audio.src = API_BASE + track.mediaUrl
    audio.load()
  }

  function play() {
    if (!hasTrack.value) return
    audio.play()
  }

  function pause() {
    audio.pause()
  }

  function togglePlay() {
    if (onTogglePause) {
      onTogglePause(isPlaying.value) // true = currently playing, so pause
    } else if (isPlaying.value) {
      pause()
    } else {
      play()
    }
  }

  function seek(time: number) {
    audio.currentTime = time
    currentTime.value = time
  }

  function setVolume(v: number) {
    volume.value = v
    audio.volume = v / 100
  }

  function playNext() {
    if (currentIndex.value < queue.value.length - 1) {
      _loadTrack(currentIndex.value + 1)
      play()
    } else {
      // Queue ended
      currentIndex.value = -1
      isPlaying.value = false
      audio.src = ''
    }
  }

  function playPrev() {
    if (currentIndex.value > 0) {
      _loadTrack(currentIndex.value - 1)
      play()
    }
  }

  /**
   * Add a track to the queue. If the queue was empty, auto-play it.
   */
  function addToQueue(track: PlayerTrack) {
    // Check if already in queue
    const existingIndex = queue.value.findIndex(t => t.songId === track.songId)
    if (existingIndex >= 0) return

    queue.value.push(track)
    if (queue.value.length === 1) {
      _loadTrack(0)
      play()
    }
  }

  /**
   * Load a full queue (from server). Auto-play the first track if nothing is playing.
   */
  function loadQueue(tracks: PlayerTrack[]) {
    // Skip update if queue hasn't changed (prevents re-render flash on poll)
    if (tracks.length === queue.value.length && tracks.every((t, i) => t.songId === queue.value[i].songId && t.coverUrl === queue.value[i].coverUrl && t.mediaUrl === queue.value[i].mediaUrl)) {
      return
    }

    const wasPlaying = isPlaying.value
    const prevIndex = currentIndex.value
    const currentSongId = currentTrack.value?.songId

    queue.value = tracks

    if (tracks.length === 0) {
      currentIndex.value = -1
      audio.src = ''
      isPlaying.value = false
      return
    }

    // If we were playing a song that's still in the queue, keep playing it
    if (currentSongId != null) {
      const newIndex = tracks.findIndex(t => t.songId === currentSongId)
      if (newIndex >= 0) {
        currentIndex.value = newIndex
        return
      }
    }

    // Queue ended (playNext set currentIndex to -1) — stay stopped, don't restart from track 0
    if (prevIndex === -1 && !wasPlaying) return

    // If nothing was playing yet, load first track but don't auto-play
    if (!wasPlaying) {
      _loadTrack(0)
      audio.pause()
    } else {
      _loadTrack(0)
      play()
    }
  }

  function playTrackBySongId(songId: number) {
    const index = queue.value.findIndex(t => t.songId === songId)
    if (index >= 0) {
      _loadTrack(index)
      play()
    }
  }

  /**
   * Set callback for when a song ends (used for server-synced rooms).
   */
  function setOnSongEnded(cb: (() => void) | null) {
    onSongEnded = cb
  }

  function setOnTogglePause(cb: ((isPaused: boolean) => void) | null) {
    onTogglePause = cb
  }

  /**
   * Sync playback from server now-playing state.
   * Called by CurrentRoomView on each poll.
   */
  function syncFromServer(nowPlaying: {
    queueId: number
    songId: number
    songTitle: string
    artist: string
    coverUrl: string
    mediaUrl: string
    startedAt: string | null
  } | null, serverIsPaused: boolean) {
    if (!nowPlaying) {
      // Nothing playing on server — stop local playback
      if (serverQueueId.value !== -1) {
        serverQueueId.value = -1
        audio.pause()
        audio.src = ''
        currentIndex.value = -1
        isPlaying.value = false
      }
      return
    }

    // Same song on server — just sync play/pause state
    if (serverQueueId.value === nowPlaying.queueId) {
      if (serverIsPaused && isPlaying.value) {
        audio.pause()
      } else if (!serverIsPaused && !isPlaying.value && hasTrack.value) {
        audio.play()
      }
      return
    }

    // New song on server — load and play it
    serverQueueId.value = nowPlaying.queueId

    // Ensure the track is in the local queue
    let index = queue.value.findIndex(t => t.songId === nowPlaying.songId)
    if (index < 0) {
      // Add to queue if not present
      queue.value.push({
        songId: nowPlaying.songId,
        title: nowPlaying.songTitle,
        artist: nowPlaying.artist,
        coverUrl: nowPlaying.coverUrl,
        mediaUrl: nowPlaying.mediaUrl,
      })
      index = queue.value.length - 1
    }

    _loadTrack(index)

    // Seek to correct position based on startedAt
    if (nowPlaying.startedAt) {
      const startedAt = new Date(nowPlaying.startedAt).getTime()
      const now = Date.now()
      const elapsed = (now - startedAt) / 1000
      // Use loadedmetadata to seek after audio is ready
      const seekHandler = () => {
        if (elapsed > 0 && elapsed < audio.duration) {
          audio.currentTime = elapsed
        }
        if (!serverIsPaused) audio.play()
        audio.removeEventListener('loadedmetadata', seekHandler)
      }
      audio.addEventListener('loadedmetadata', seekHandler)
      // Fallback: if metadata already loaded
      if (audio.readyState >= 1) {
        if (elapsed > 0 && elapsed < (audio.duration || Infinity)) {
          audio.currentTime = elapsed
        }
        if (!serverIsPaused) audio.play()
      }
    } else {
      if (!serverIsPaused) audio.play()
    }
  }

  return {
    queue,
    currentIndex,
    isPlaying,
    currentTime,
    duration,
    volume,
    currentTrack,
    hasTrack,
    serverQueueId,
    play,
    pause,
    togglePlay,
    seek,
    setVolume,
    playNext,
    playPrev,
    addToQueue,
    loadQueue,
    playTrackBySongId,
    setOnSongEnded,
    setOnTogglePause,
    syncFromServer,
  }
})
