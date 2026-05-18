const api = require('../../utils/api')

const COLORS = ['#1e6fb5', '#e8854a', '#6b5b95', '#88b04b', '#d64161', '#2c3e50', '#f39c12']

function getColorById(id) {
  return COLORS[(id || 0) % COLORS.length]
}

Page({
  data: {
    favoriteList: [],
    loading: false,
    showRoomDialog: false,
    roomCodeInput: '',
    pendingOrderSongId: 0,
    joiningRoom: false
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ current: 3 })
    }
    this.loadFavorites()
  },

  loadFavorites() {
    this.setData({ loading: true })
    api.request({ url: '/favorites' }).then(res => {
      const orderedIds = wx.getStorageSync('orderedSongIds') || []
      const favorites = (res || []).map(item => {
        const c = api.toMediaUrl(item.coverUrl || item.songCoverUrl || '')
        const sid = item.songId || item.id
        return {
          id: sid,
          name: item.title || item.songTitle || '未知歌曲',
          artist: item.artist || item.songArtist || '未知歌手',
          cover: c,
          coverOk: !!c,
          coverColor: getColorById(sid),
          ordered: orderedIds.includes(sid)
        }
      })
      this.setData({ favoriteList: favorites, loading: false })
      wx.setStorageSync('favoriteSongIds', favorites.map(f => f.id))
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    })
  },

  removeFavorite(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.favoriteList.find(item => item.id === id)
    api.request({ url: '/favorites/' + id, method: 'DELETE' }).then(() => {
      this.setData({
        favoriteList: this.data.favoriteList.filter(item => item.id !== id)
      })
      this.updateFavoriteStorage(id, false)
      wx.showToast({ title: '已取消收藏: ' + (song?.name || ''), icon: 'success' })
    }).catch(() => {
      wx.showToast({ title: '操作失败', icon: 'none' })
    })
  },

  orderSong(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.favoriteList.find(item => item.id === id)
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
            const favoriteList = this.data.favoriteList.map(item => {
              if (item.id === id) return { ...item, ordered: false }
              return item
            })
            this.setData({ favoriteList })
            wx.showToast({ title: '已取消点歌', icon: 'success' })
            this.updateOrderedStorage(id, false)
            this.notifyQueueUpdate()
          }).catch(() => {
            wx.showToast({ title: '取消失败', icon: 'none' })
          })
        } else {
          const favoriteList = this.data.favoriteList.map(item => {
            if (item.id === id) return { ...item, ordered: false }
            return item
          })
          this.setData({ favoriteList })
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
          const favoriteList = this.data.favoriteList.map(item => {
            if (item.id === id) return { ...item, ordered: true }
            return item
          })
          this.setData({ favoriteList })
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

  goToDetail(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.favoriteList.find(item => item.id === id)
    if (!song) {
      wx.showToast({ title: '数据错误', icon: 'none' })
      return
    }
    wx.navigateTo({
      url: '/pages/detail/detail?songData=' + encodeURIComponent(JSON.stringify(song))
    })
  },

  onCoverError(e) {
    const id = e.currentTarget.dataset.id
    const idx = this.data.favoriteList.findIndex(item => item.id === id)
    if (idx >= 0) {
      this.setData({ ['favoriteList[' + idx + '].coverOk']: false })
    }
  },

  goBack() {
    wx.switchTab({ url: '/pages/home/home' })
  },

  openSearch() {
    wx.showToast({ title: '打开搜索', icon: 'none' })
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
        const favoriteList = this.data.favoriteList.map(item => {
          if (item.id === id) return { ...item, ordered: true }
          return item
        })
        this.setData({ favoriteList, pendingOrderSongId: 0 })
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