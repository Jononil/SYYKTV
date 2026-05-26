const api = require('../../utils/api')
const ws = require('../../utils/ws')
const h = require('../../utils/helpers')

Page({
  data: {
    loading: false,
    isPlaying: false,
    currentTime: 0,
    totalTime: 0,
    playingSong: {
      id: 0,
      name: '等待点歌...',
      artist: '',
      cover: '',
      coverOk: false,
      coverColor: h.COLORS[0]
    },
    orderList: [],
    roomNumber: '...',
    onlineUsers: 0,
    songsQueued: 0,
    currentRoomId: 0,
    roomCodeInput: '',
    joiningRoom: false,
    draggingIndex: -1,
    draggedId: -1,
    startY: 0,
    initialIndex: -1,
    itemHeight: 104,
    chatMessages: [],
    chatInput: '',
    chatScrollTop: 9999,
    showChat: true,
    _serverQueueId: -1,
    statusBarHeight: getApp().globalData.statusBarHeight
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ current: 2 })
    }
    this._setupWebSocket()
    this.loadRoomInfo()
    const needsRefresh = wx.getStorageSync('queueNeedsRefresh')
    if (needsRefresh) {
      wx.removeStorageSync('queueNeedsRefresh')
    }
    this.loadQueue()
    this.startPolling()
  },

  onHide() {
    this.stopPolling()
    ws.disconnect()
  },

  onLoad() {
    this.audioContext = getApp().audioContext
    this._isActive = true
    this.bindAudioEvents()
  },

  onUnload() {
    this._isActive = false
    this.unbindAudioEvents()
    this.stopPolling()
    ws.disconnect()
  },

  bindAudioEvents() {
    const ac = this.audioContext
    const self = this
    this._onTimeUpdate = () => {
      if (!self._isActive) return
      const currentTime = Math.floor(ac.currentTime)
      const totalTime = Math.floor(ac.duration) || 0
      self.setData({ currentTime, totalTime })
    }
    this._onPlay = () => { if (self._isActive) self.setData({ isPlaying: true }) }
    this._onPause = () => { if (self._isActive) self.setData({ isPlaying: false }) }
    this._onEnded = () => {
      if (!self._isActive) return
      api.request({ url: '/room/skip', method: 'POST' }).catch(() => {})
    }
    this._onError = () => {
      if (!self._isActive) return
      self.setData({ isPlaying: false })
      wx.showToast({ title: '音频加载失败，跳到下一首', icon: 'none' })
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

  loadRoomInfo() {
    return api.request({ url: '/room/current' }).then(res => {
      const roomId = res.roomId || 0
      this.setData({
        roomNumber: res.roomCode || 'N/A',
        onlineUsers: res.onlineUsers || 0,
        songsQueued: res.songsQueued || 0,
        currentRoomId: roomId
      })
      if (roomId) {
        api.clearRoomCache()
        api.getCurrentRoomId()
        if (!ws.isConnected()) {
          ws.connect(roomId)
        }
      }
      // Sync playback from server
      this._syncPlayback(res.nowPlaying, res.isPaused)
    }).catch(() => {})
  },

  _syncPlayback(nowPlaying, isPaused) {
    const ac = this.audioContext
    if (!nowPlaying) {
      // Nothing playing on server
      if (this.data._serverQueueId !== -1) {
        this.setData({ _serverQueueId: -1 })
        ac.stop()
        this.setData({
          isPlaying: false, currentTime: 0, totalTime: 0,
          playingSong: { id: 0, name: '等待点歌...', artist: '', cover: '', coverOk: false, coverColor: h.COLORS[0] }
        })
      }
      return
    }

    // Same song — just sync play/pause
    if (this.data._serverQueueId === nowPlaying.queueId) {
      if (isPaused && this.data.isPlaying) {
        ac.pause()
      } else if (!isPaused && !this.data.isPlaying) {
        ac.play()
      }
      return
    }

    // New song — load and play
    this.setData({ _serverQueueId: nowPlaying.queueId })
    const mediaUrl = api.toMediaUrl(nowPlaying.mediaUrl || '')
    const cover = api.toMediaUrl(nowPlaying.coverUrl || '')

    this.setData({
      playingSong: {
        id: nowPlaying.songId,
        name: nowPlaying.songTitle || '未知歌曲',
        artist: nowPlaying.artist || '未知歌手',
        cover: cover,
        coverOk: !!cover,
        coverColor: h.getColorById(nowPlaying.songId),
        user: ''
      }
    })

    if (mediaUrl) {
      ac.src = mediaUrl
      if (!isPaused) {
        ac.play()
      }
    }
  },

  onRoomCodeInput(e) {
    this.setData({ roomCodeInput: e.detail.value })
  },

  joinRoom() {
    const code = this.data.roomCodeInput.trim().toUpperCase()
    if (!code) {
      wx.showToast({ title: '请输入房间码', icon: 'none' })
      return
    }
    this.setData({ joiningRoom: true })
    api.clearRoomCache()
    api.request({
      url: '/rooms/join',
      method: 'POST',
      data: { roomCode: code }
    }).then(() => {
      this.setData({ joiningRoom: false, roomCodeInput: '' })
      wx.showToast({ title: '已加入房间', icon: 'success' })
      this.loadRoomInfo()
      this.loadQueue()
    }).catch(err => {
      this.setData({ joiningRoom: false })
      wx.showToast({ title: err.message || '加入失败', icon: 'none' })
    })
  },

  leaveRoom() {
    const roomId = this.data.currentRoomId
    if (!roomId) return
    wx.showModal({
      title: '退出房间',
      content: '退出后将清除你点播的歌曲，确定退出？',
      confirmText: '退出',
      confirmColor: '#e8854a',
      success: (res) => {
        if (!res.confirm) return
        api.request({
          url: '/rooms/' + roomId + '/leave',
          method: 'POST'
        }).then(() => {
          api.clearRoomCache()
          this.audioContext.stop()
          ws.disconnect()
          this.setData({
            currentRoomId: 0,
            roomNumber: '...',
            onlineUsers: 0,
            songsQueued: 0,
            orderList: [],
            chatMessages: [],
            isPlaying: false,
            currentTime: 0,
            totalTime: 0,
            playingSong: { id: 0, name: '等待点歌...', artist: '', cover: '', coverOk: false, coverColor: h.COLORS[0] }
          })
          wx.setStorageSync('orderedSongIds', [])
          wx.showToast({ title: '已退出房间', icon: 'success' })
        }).catch(err => {
          wx.showToast({ title: err.message || '退出失败', icon: 'none' })
        })
      }
    })
  },

  loadQueue() {
    this.setData({ loading: true })
    api.request({ url: '/room/queue' }).then(res => {
      const queue = res || []
      if (queue.length > 0) {
        const orderList = queue.map((item, index) => {
          const c = api.toMediaUrl(item.coverUrl || item.songCoverUrl || '')
          const sid = item.songId || item.id
          return {
            id: item.id,
            songId: sid,
            rank: index + 1,
            name: item.songTitle || item.title || '未知歌曲',
            artist: item.artist || item.songArtist || '未知歌手',
            cover: c,
            coverOk: !!c,
            coverColor: h.getColorById(sid),
            user: item.orderedBy || item.requestedBy || item.userName || '匿名'
          }
        })
        this.setData({ orderList })
        wx.setStorageSync('orderedSongIds', orderList.map(i => i.songId))
      } else {
        this.setData({ orderList: [] })
        wx.setStorageSync('orderedSongIds', [])
      }
      this.setData({ loading: false })
    }).catch(() => {
      this.setData({ loading: false })
    })
  },

  togglePlay() {
    const willPause = this.data.isPlaying
    api.request({
      url: '/room/pause',
      method: 'POST',
      data: { isPaused: willPause }
    }).catch(() => {})
  },

  onProgressTap(e) {
    if (!this.data.totalTime) return
    const query = wx.createSelectorQuery()
    query.select('.progress-track').boundingClientRect(rect => {
      if (!rect) return
      const ratio = Math.max(0, Math.min(1, (e.detail.x - rect.left) / rect.width))
      const seekTo = Math.floor(ratio * this.data.totalTime)
      this.audioContext.seek(seekTo)
      this.setData({ currentTime: seekTo })
    }).exec()
  },

  prevSong() {
    wx.showToast({ title: '已是第一首', icon: 'none' })
  },

  playNext() {
    api.request({
      url: '/room/skip',
      method: 'POST'
    }).catch(() => {
      wx.showToast({ title: '切歌失败', icon: 'none' })
    })
  },

  nextSong() {
    this.playNext()
  },

  moveUp(e) {
    const id = e.currentTarget.dataset.id
    const { orderList } = this.data
    const index = orderList.findIndex(item => item.id === id)
    if (index > 0) {
      const list = [...orderList]
      const [moved] = list.splice(index, 1)
      list.splice(index - 1, 0, moved)
      const orderedIds = list.map(item => item.id)
      api.request({
        url: '/room/queue/reorder',
        method: 'POST',
        data: { orderedIds }
      }).then(() => {
        this.loadQueue()
        wx.showToast({ title: '已上移', icon: 'success' })
      }).catch(() => {
        wx.showToast({ title: '上移失败', icon: 'none' })
      })
    }
  },

  deleteItem(e) {
    const id = e.currentTarget.dataset.id
    const songName = this.data.orderList.find(item => item.id === id)?.name
    api.request({
      url: '/room/queue/' + id,
      method: 'DELETE'
    }).then(() => {
      this.loadQueue()
      wx.showToast({ title: '已删除: ' + songName, icon: 'success' })
    }).catch(() => {
      wx.showToast({ title: '删除失败', icon: 'none' })
    })
  },

  goToDetail(e) {
    const type = e.currentTarget.dataset.type
    const songId = e.currentTarget.dataset.songId
    let song = null

    if (type === 'playing') {
      song = this.data.playingSong
    } else if (type === 'order') {
      song = this.data.orderList.find(item => item.songId === songId)
    }

    if (!song) {
      wx.showToast({ title: '数据错误', icon: 'none' })
      return
    }

    wx.navigateTo({
      url: '/pages/detail/detail?songData=' + encodeURIComponent(JSON.stringify(song))
    })
  },

  onPlayingCoverError() {
    this.setData({ 'playingSong.coverOk': false })
  },

  onCoverError(e) {
    const id = e.currentTarget.dataset.id
    const idx = this.data.orderList.findIndex(item => item.id === id)
    if (idx >= 0) {
      this.setData({ ['orderList[' + idx + '].coverOk']: false })
    }
  },

  openMenu() {
    wx.showToast({ title: '打开菜单', icon: 'none' })
  },

  openSearch() {
    wx.showToast({ title: '打开搜索', icon: 'none' })
  },

  onTouchStart(e) {
    const index = parseInt(e.currentTarget.dataset.index)
    if (index === 0) return
    const item = this.data.orderList[index]
    if (!item) return
    this.setData({
      draggingIndex: index,
      draggedId: item.id,
      startY: e.touches[0].clientY,
      initialIndex: index
    })
    wx.createSelectorQuery().select('.order-item').boundingClientRect(rect => {
      if (rect) {
        this.setData({ itemHeight: rect.height + 4 })
      }
    }).exec()
  },

  onTouchMove(e) {
    if (this.data.draggingIndex === -1 || this.data.draggedId === -1) return
    const { draggedId, startY, initialIndex, itemHeight: h, orderList } = this.data
    const currentY = e.touches[0].clientY
    const itemHeight = h || 104
    const currentPos = orderList.findIndex(it => it.id === draggedId)
    if (currentPos < 0) return
    const steps = Math.round((currentY - startY) / itemHeight)
    const target = Math.max(0, Math.min(initialIndex + steps, orderList.length - 1))
    if (target === currentPos) return
    const list = [...orderList]
    const [moved] = list.splice(currentPos, 1)
    list.splice(target, 0, moved)
    this.setData({
      orderList: list.map((it, i) => ({ ...it, rank: i + 1 })),
      draggingIndex: target
    })
  },

  onTouchEnd() {
    if (this.data.draggingIndex === -1) return
    const { orderList, draggedId } = this.data
    const finalIndex = orderList.findIndex(it => it.id === draggedId)
    if (finalIndex >= 0 && finalIndex !== this.data.initialIndex) {
      const orderedIds = orderList.map(item => item.id)
      api.request({
        url: '/room/queue/reorder',
        method: 'POST',
        data: { orderedIds }
      }).then(() => {
        wx.showToast({ title: '排序已更新', icon: 'success' })
      }).catch(() => {
        this.loadQueue()
        wx.showToast({ title: '排序失败', icon: 'none' })
      })
    }
    this.setData({
      draggingIndex: -1,
      draggedId: -1,
      startY: 0,
      initialIndex: -1
    })
  },

  // 聊天相关
  _setupWebSocket() {
    ws.off('PlaybackChanged')
    ws.off('QueueUpdated')

    ws.on('PlaybackChanged', (data) => {
      this._syncPlayback(data.nowPlaying, data.isPaused)
    })

    ws.on('QueueUpdated', () => {
      this.loadQueue()
    })
  },

  startPolling() {
    // Wait for room info to load before first chat fetch
    this.loadRoomInfo().then(() => {
      this.loadChatMessages()
    }).catch(() => {})
    this._createPollTimer(ws.isConnected() ? 10000 : 2000)
  },

  _createPollTimer(interval) {
    if (this.pollTimer) clearInterval(this.pollTimer)
    this._wsConnected = ws.isConnected()
    this.pollTimer = setInterval(() => {
      this.loadRoomInfo().then(() => {
        this.loadChatMessages()
      }).catch(() => {})
      this.loadQueue()
      const nowConnected = ws.isConnected()
      if (nowConnected !== this._wsConnected) {
        this._createPollTimer(nowConnected ? 10000 : 2000)
      }
    }, interval)
  },

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  },

  loadChatMessages() {
    const { currentRoomId } = this.data
    if (!currentRoomId) return
    api.request({ url: '/chat/messages?roomId=' + currentRoomId }).then(res => {
      const messages = (res || []).map(msg => ({
        id: msg.id,
        nickname: msg.nickname,
        message: msg.message,
        time: msg.timestamp
      }))
      this.setData({
        chatMessages: messages,
        chatScrollTop: messages.length * 200
      })
    }).catch(() => {})
  },

  sendChat() {
    const { chatInput, currentRoomId } = this.data
    if (!chatInput.trim()) return
    if (!currentRoomId) {
      wx.showToast({ title: '请先加入房间', icon: 'none' })
      return
    }
    api.request({
      url: '/chat/send',
      method: 'POST',
      data: { roomId: currentRoomId, message: chatInput.trim() }
    }).then(() => {
      this.setData({ chatInput: '' })
      this.loadChatMessages()
    }).catch(err => {
      wx.showToast({ title: err.message || '发送失败', icon: 'none' })
    })
  },

  onChatInput(e) {
    this.setData({ chatInput: e.detail.value })
  },

  toggleChat() {
    this.setData({ showChat: !this.data.showChat })
  }
})