const api = require('../../utils/api')

const COLORS = ['#1e6fb5', '#e8854a', '#6b5b95', '#88b04b', '#d64161', '#2c3e50', '#f39c12']

function getColorById(id) {
  return COLORS[(id || 0) % COLORS.length]
}

Page({
  data: {
    searchText: '',
    activeTagIndex: 0,
    tags: ['推荐', '流行', '摇滚', '民谣', '电子', 'R&B', '嘻哈', '古典'],
    songList: [],
    loading: false,
    showFeedback: false,
    feedbackType: 'request_song',
    feedbackSongName: '',
    feedbackArtist: '',
    feedbackDesc: '',
    showRoomDialog: false,
    roomCodeInput: '',
    pendingOrderSongId: 0,
    joiningRoom: false
  },

  onLoad() {
    this.fetchSongs()
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ current: 0 })
    }
    this.syncOrderedState()
    this.syncFavoriteState()
  },

  syncOrderedState() {
    if (this.data.songList.length === 0) return
    const orderedIds = wx.getStorageSync('orderedSongIds') || []
    const songList = this.data.songList.map(item => ({
      ...item,
      ordered: orderedIds.includes(item.id)
    }))
    this.setData({ songList })
  },

  syncFavoriteState() {
    if (this.data.songList.length === 0) return
    const favoriteIds = wx.getStorageSync('favoriteSongIds') || []
    const songList = this.data.songList.map(item => ({
      ...item,
      liked: favoriteIds.includes(item.id)
    }))
    this.setData({ songList })
  },

  fetchSongs(genre) {
    this.setData({ loading: true })
    const params = { pageSize: 20 }
    if (genre) params.genre = genre
    api.request({
      url: '/songs',
      data: params
    }).then(res => {
      const favoriteIds = wx.getStorageSync('favoriteSongIds') || []
      const songs = (res.items || []).map(item => ({
        id: item.id,
        name: item.title || '未知歌曲',
        artist: item.artist || '未知歌手',
        album: item.genre || '',
        cover: api.toMediaUrl(item.coverUrl || ''),
        coverOk: !!item.coverUrl,
        coverColor: getColorById(item.id),
        liked: favoriteIds.includes(item.id),
        duration: item.duration || 240
      }))
      this.setData({ songList: songs, loading: false })
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    })
  },

  onSearchInput(e) {
    this.setData({ searchText: e.detail.value })
  },

  onSearch() {
    const { searchText } = this.data
    if (!searchText) {
      wx.showToast({ title: '请输入搜索内容', icon: 'none' })
      return
    }
    this.setData({ loading: true })
    api.request({
      url: '/songs',
      data: { search: searchText, pageSize: 20 }
    }).then(res => {
      const favoriteIds = wx.getStorageSync('favoriteSongIds') || []
      const songs = (res.items || []).map(item => ({
        id: item.id,
        name: item.title || '未知歌曲',
        artist: item.artist || '未知歌手',
        album: item.genre || '',
        cover: api.toMediaUrl(item.coverUrl || ''),
        coverOk: !!item.coverUrl,
        coverColor: getColorById(item.id),
        liked: favoriteIds.includes(item.id),
        duration: item.duration || 240
      }))
      this.setData({ songList: songs, loading: false })
      if (songs.length === 0) {
        wx.showToast({ title: '未找到相关歌曲', icon: 'none' })
      }
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '搜索失败', icon: 'none' })
    })
  },

  toggleTag(e) {
    const index = e.currentTarget.dataset.index
    this.setData({ activeTagIndex: index })
    const genres = ['', '流行', '摇滚', '民谣', '电子', 'R&B', '嘻哈', '古典']
    this.fetchSongs(genres[index])
  },

  toggleLike(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.songList.find(item => item.id === id)
    if (!song) return
    if (song.liked) {
      api.request({ url: '/favorites/' + id, method: 'DELETE' }).then(() => {
        const songList = this.data.songList.map(item => {
          if (item.id === id) return { ...item, liked: false }
          return item
        })
        this.setData({ songList })
        this.updateFavoriteStorage(id, false)
        wx.showToast({ title: '已取消收藏', icon: 'success' })
      })
    } else {
      api.request({ url: '/favorites/' + id, method: 'POST' }).then(() => {
        const songList = this.data.songList.map(item => {
          if (item.id === id) return { ...item, liked: true }
          return item
        })
        this.setData({ songList })
        this.updateFavoriteStorage(id, true)
        wx.showToast({ title: '已添加收藏', icon: 'success' })
      })
    }
  },

  orderSong(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.songList.find(item => item.id === id)
    if (!song) return
    
    const isOrdered = song.ordered || false
    
    if (isOrdered) {
      api.request({ url: '/room/queue' }).then(queue => {
        const queueItem = (queue || []).find(item => item.songId === song.id)
        if (queueItem && queueItem.id) {
          api.request({
            url: '/room/queue/' + queueItem.id,
            method: 'DELETE'
          }).then(() => {
            console.log('取消点歌成功，queueId:', queueItem.id, 'songId:', id)
            const songList = this.data.songList.map(item => {
              if (item.id === id) return { ...item, ordered: false }
              return item
            })
            this.setData({ songList })
            wx.showToast({ title: '已取消点歌', icon: 'success' })
            this.updateOrderedStorage(id, false)
            this.notifyQueueUpdate()
          }).catch((err) => {
            console.log('取消点歌失败:', err)
            wx.showToast({ title: '取消失败', icon: 'none' })
          })
        } else {
          console.log('未找到队列项，songId:', id)
          const songList = this.data.songList.map(item => {
            if (item.id === id) return { ...item, ordered: false }
            return item
          })
          this.setData({ songList })
          wx.showToast({ title: '已取消点歌', icon: 'success' })
        }
      }).catch(() => {
        wx.showToast({ title: '获取队列失败', icon: 'none' })
      })
    } else {
      api.getCurrentRoomId().then(roomId => {
        if (!roomId) {
          this.setData({ showRoomDialog: true, roomCodeInput: '', pendingOrderSongId: id })
          return
        }
        api.request({
          url: '/room/queue',
          method: 'POST',
          data: { songId: song.id, roomId: roomId }
        }).then(() => {
          const songList = this.data.songList.map(item => {
            if (item.id === id) return { ...item, ordered: true }
            return item
          })
          this.setData({ songList })
          wx.showToast({ title: '已点歌: ' + song.name, icon: 'success' })
          this.updateOrderedStorage(song.id, true)
          this.notifyQueueUpdate()
        }).catch(() => {
          wx.showToast({ title: '点歌失败', icon: 'none' })
        })
      })
    }
  },

  notifyQueueUpdate() {
    try {
      const pages = getCurrentPages()
      const listPage = pages.find(page => page.route === 'pages/list/list')
      if (listPage && typeof listPage.loadQueue === 'function') {
        listPage.loadQueue()
      }
    } catch (e) {
      console.log('notifyQueueUpdate error:', e)
    }
  },

  updateOrderedStorage(songId, add) {
    let ids = wx.getStorageSync('orderedSongIds') || []
    if (add) {
      if (!ids.includes(songId)) ids.push(songId)
    } else {
      ids = ids.filter(id => id !== songId)
    }
    wx.setStorageSync('orderedSongIds', ids)
  },

  updateFavoriteStorage(songId, add) {
    let ids = wx.getStorageSync('favoriteSongIds') || []
    if (add) {
      if (!ids.includes(songId)) ids.push(songId)
    } else {
      ids = ids.filter(id => id !== songId)
    }
    wx.setStorageSync('favoriteSongIds', ids)
  },

  onCoverError(e) {
    const id = e.currentTarget.dataset.id
    const songList = this.data.songList.map(item => {
      if (item.id === id) {
        return { ...item, coverOk: false }
      }
      return item
    })
    this.setData({ songList })
  },

  goToDetail(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.songList.find(item => item.id === id)
    if (!song) {
      wx.showToast({ title: '数据错误', icon: 'none' })
      return
    }
    wx.navigateTo({
      url: '/pages/detail/detail?songData=' + encodeURIComponent(JSON.stringify(song))
    })
  },

  openMenu() {
    wx.showToast({ title: '打开菜单', icon: 'none' })
  },

  openSearch() {
    wx.showToast({ title: '打开搜索', icon: 'none' })
  },

  // 反馈相关
  openFeedback() {
    this.setData({
      showFeedback: true,
      feedbackType: 'request_song',
      feedbackSongName: '',
      feedbackArtist: '',
      feedbackDesc: ''
    })
  },

  closeFeedback() {
    this.setData({ showFeedback: false })
  },

  onFeedbackTypeChange(e) {
    const types = ['request_song', 'report_error', 'other']
    this.setData({ feedbackType: types[e.detail.value] || 'request_song' })
  },

  onFeedbackInput(e) {
    const field = e.currentTarget.dataset.field
    this.setData({ [field]: e.detail.value })
  },

  submitFeedback() {
    const { feedbackType, feedbackSongName, feedbackArtist, feedbackDesc } = this.data
    if (feedbackType === 'request_song' && !feedbackSongName.trim()) {
      wx.showToast({ title: '请输入歌曲名称', icon: 'none' })
      return
    }
    api.request({
      url: '/feedbacks',
      method: 'POST',
      data: {
        feedbackType: feedbackType,
        songName: feedbackSongName.trim(),
        artist: feedbackArtist.trim(),
        description: feedbackDesc.trim()
      }
    }).then(() => {
      this.setData({ showFeedback: false })
      wx.showToast({ title: '反馈已提交，感谢您的建议', icon: 'success' })
    }).catch(() => {
      wx.showToast({ title: '提交失败', icon: 'none' })
    })
  },

  // 房间弹窗相关
  closeRoomDialog() {
    this.setData({ showRoomDialog: false, pendingOrderSongId: 0 })
  },

  onRoomDialogInput(e) {
    this.setData({ roomCodeInput: e.detail.value })
  },

  joinRoomFromDialog() {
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
      this.setData({ joiningRoom: false, showRoomDialog: false })
      wx.showToast({ title: '已加入房间', icon: 'success' })
      this.doPendingOrder()
    }).catch(err => {
      this.setData({ joiningRoom: false })
      wx.showToast({ title: err.message || '加入失败', icon: 'none' })
    })
  },

  requestRoomFromDialog() {
    api.request({
      url: '/roomrequests',
      method: 'POST'
    }).then(() => {
      this.setData({ showRoomDialog: false, pendingOrderSongId: 0 })
      wx.showModal({
        title: '申请已提交',
        content: '等待管理员审批，请稍后',
        showCancel: false
      })
    }).catch(err => {
      wx.showToast({ title: err.message || '申请失败', icon: 'none' })
    })
  },

  doPendingOrder() {
    const id = this.data.pendingOrderSongId
    if (!id) return
    api.getCurrentRoomId().then(roomId => {
      if (!roomId) return
      api.request({
        url: '/room/queue',
        method: 'POST',
        data: { songId: id, roomId: roomId }
      }).then(() => {
        const songList = this.data.songList.map(item => {
          if (item.id === id) return { ...item, ordered: true }
          return item
        })
        this.setData({ songList, pendingOrderSongId: 0 })
        wx.showToast({ title: '已点歌', icon: 'success' })
        this.updateOrderedStorage(id, true)
        this.notifyQueueUpdate()
      }).catch(() => {
        wx.showToast({ title: '点歌失败', icon: 'none' })
      })
    })
  },

  stopPropagation() {}
})