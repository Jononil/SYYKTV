const api = require('../../utils/api')

const COLORS = ['#1e6fb5', '#e8854a', '#6b5b95', '#88b04b', '#d64161', '#2c3e50', '#f39c12']

const DEFAULT_LYRICS = [
  { time: 0, text: '前奏' },
  { time: 10, text: '这是一首美妙的歌曲' },
  { time: 15, text: '让我们一起聆听' },
  { time: 20, text: '感受音乐的魅力' },
  { time: 25, text: '享受这段时光' },
  { time: 30, text: '歌声在耳边响起' },
  { time: 35, text: '心情也变得愉悦' },
  { time: 40, text: '跟着节奏摇摆' },
  { time: 45, text: '释放所有烦恼' },
  { time: 50, text: '这就是音乐的力量' },
  { time: 55, text: '让我们沉浸其中' },
  { time: 60, text: '享受每一个音符' },
  { time: 65, text: '感受旋律的美好' },
  { time: 70, text: '直到歌曲结束' },
  { time: 75, text: '留下美好的回忆' }
]

function getColorById(id) {
  return COLORS[(id || 0) % COLORS.length]
}

Page({
  data: {
    song: {
      id: 0,
      name: '未知歌曲',
      artist: '未知歌手',
      album: '',
      cover: '',
      coverOk: false,
      coverColor: COLORS[0],
      duration: 240
    },
    lyrics: [],
    isPlaying: false,
    currentTime: 0,
    duration: 240,
    currentLyricIndex: 0,
    isLiked: false,
    lyricsScrollTop: 0
  },

  onLoad(options) {
    this.audioContext = getApp().audioContext
    this._serverQueueId = -1
    this.bindAudioEvents()

    if (options && options.songData) {
      try {
        const songData = JSON.parse(decodeURIComponent(options.songData))
        songData.coverOk = !!songData.cover
        songData.coverColor = songData.coverColor || getColorById(songData.id)
        this.setData({
          song: songData,
          duration: songData.duration || 240
        })
        this.fetchSongDetail(songData.id)
        this.checkLikeStatus(songData.id)
      } catch (e) {
        this.loadDefaultSong()
      }
    } else {
      this.loadDefaultSong()
    }

    // Poll server playback state every 2 seconds
    this._pollTimer = setInterval(() => {
      this._syncFromServer()
    }, 2000)
  },

  onUnload() {
    this.unbindAudioEvents()
    if (this._pollTimer) {
      clearInterval(this._pollTimer)
      this._pollTimer = null
    }
  },

  _syncFromServer() {
    api.request({ url: '/room/current' }).then(res => {
      const np = res.nowPlaying
      const isPaused = res.isPaused
      const ac = this.audioContext
      if (!np) return
      if (this._serverQueueId === np.queueId) {
        if (isPaused && this.data.isPlaying) ac.pause()
        else if (!isPaused && !this.data.isPlaying) ac.play()
        return
      }
      this._serverQueueId = np.queueId
      const mediaUrl = api.toMediaUrl(np.mediaUrl || '')
      if (mediaUrl) {
        ac.src = mediaUrl
        if (!isPaused) ac.play()
      }
    }).catch(() => {})
  },

  bindAudioEvents() {
    const ac = this.audioContext
    this._onTimeUpdate = () => {
      const currentTime = Math.floor(ac.currentTime)
      const duration = Math.floor(ac.duration) || this.data.duration
      this.setData({ currentTime, duration })
      this.updateLyricIndex(currentTime)
    }
    this._onPlay = () => { this.setData({ isPlaying: true }) }
    this._onPause = () => { this.setData({ isPlaying: false }) }
    this._onEnded = () => {
      this.setData({ isPlaying: false, currentTime: 0 })
      api.request({ url: '/room/skip', method: 'POST' }).catch(() => {})
    }
    this._onError = () => {
      this.setData({ isPlaying: false })
      wx.showToast({ title: '音频加载失败', icon: 'none' })
      api.request({ url: '/room/skip', method: 'POST' }).catch(() => {})
    }
    ac.onTimeUpdate(this._onTimeUpdate)
    ac.onPlay(this._onPlay)
    ac.onPause(this._onPause)
    ac.onEnded(this._onEnded)
    ac.onError(this._onError)
  },

  unbindAudioEvents() {
    const ac = this.audioContext
    if (ac) {
      ac.offTimeUpdate(this._onTimeUpdate)
      ac.offPlay(this._onPlay)
      ac.offPause(this._onPause)
      ac.offEnded(this._onEnded)
      ac.offError(this._onError)
    }
  },

  fetchSongDetail(songId) {
    api.request({ url: '/songs/' + songId }).then(res => {
      // 设置音频源
      if (res && res.mediaUrl) {
        this.audioContext.src = api.toMediaUrl(res.mediaUrl)
      }
      if (res && res.lyrics) {
        try {
          const lyrics = JSON.parse(res.lyrics)
          if (Array.isArray(lyrics) && lyrics.length > 0) {
            this.setData({ lyrics })
            return
          }
        } catch (e) {}
      }
      this.setData({ lyrics: DEFAULT_LYRICS })
    }).catch(() => {
      this.setData({ lyrics: DEFAULT_LYRICS })
    })
  },

  loadDefaultSong() {
    this.setData({
      song: {
        id: 1,
        name: '光年之外',
        artist: 'G.E.M.邓紫棋',
        album: '光年之外',
        cover: '',
        coverOk: false,
        coverColor: COLORS[1],
        duration: 240
      },
      lyrics: DEFAULT_LYRICS
    })
  },

  checkLikeStatus(songId) {
    api.request({ url: '/favorites' }).then(res => {
      const isLiked = (res || []).some(item => (item.songId || item.id) === songId)
      this.setData({ isLiked })
    }).catch(() => {})
  },

  toggleLike() {
    const { song, isLiked } = this.data
    if (isLiked) {
      api.request({ url: '/favorites/' + song.id, method: 'DELETE' }).then(() => {
        this.setData({ isLiked: false })
        wx.showToast({ title: '已取消收藏', icon: 'success' })
      }).catch(() => {
        wx.showToast({ title: '操作失败', icon: 'none' })
      })
    } else {
      api.request({ url: '/favorites/' + song.id, method: 'POST' }).then(() => {
        this.setData({ isLiked: true })
        wx.showToast({ title: '已添加收藏', icon: 'success' })
      }).catch(() => {
        wx.showToast({ title: '操作失败', icon: 'none' })
      })
    }
  },

  updateLyricIndex(currentTime) {
    const { lyrics } = this.data
    for (let i = lyrics.length - 1; i >= 0; i--) {
      if (currentTime >= lyrics[i].time) {
        if (this.data.currentLyricIndex !== i) {
          this.setData({ currentLyricIndex: i })
          this.scrollToLyric(i)
        }
        break
      }
    }
  },

  scrollToLyric(index) {
    wx.createSelectorQuery().select(`#lyric-${index}`).boundingClientRect((rect) => {
      if (rect) {
        wx.createSelectorQuery().select('.lyrics-scroll').boundingClientRect((scrollRect) => {
          if (scrollRect) {
            const scrollTop = rect.top - scrollRect.top - 100
            this.setData({ lyricsScrollTop: Math.max(0, scrollTop) })
          }
        }).exec()
      }
    }).exec()
  },

  togglePlay() {
    const willPause = this.data.isPlaying
    api.request({
      url: '/room/pause',
      method: 'POST',
      data: { isPaused: willPause }
    }).catch(() => {})
  },

  prevSong() {
    wx.showToast({ title: '上一首', icon: 'none' })
  },

  nextSong() {
    wx.showToast({ title: '下一首', icon: 'none' })
  },

  onCoverError() {
    this.setData({ 'song.coverOk': false })
  },

  seekTo(e) {
    const touchX = e.touches ? e.touches[0].clientX : e.detail.x
    wx.createSelectorQuery().select('.progress-track').boundingClientRect((rect) => {
      if (rect) {
        const percent = (touchX - rect.left) / rect.width
        const duration = Math.floor(this.audioContext.duration) || this.data.duration
        const newTime = Math.max(0, Math.min(duration, Math.floor(percent * duration)))
        this.audioContext.seek(newTime)
      }
    }).exec()
  },

  goBack() {
    wx.navigateBack()
  }
})
