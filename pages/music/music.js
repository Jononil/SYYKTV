const api = require('../../utils/api')

const COLORS = ['#1e6fb5', '#e8854a', '#6b5b95', '#88b04b', '#d64161', '#2c3e50', '#f39c12']

function getColorById(id) {
  return COLORS[(id || 0) % COLORS.length]
}

Page({
  data: {
    activeTabIndex: 0,
    tabs: ['日榜', '周榜'],
    chartList: [],
    loading: false,
    showRoomDialog: false,
    roomCodeInput: '',
    pendingOrderSongId: 0,
    joiningRoom: false
  },

  onLoad() {
    this.fetchDailyChart()
  },

  onShow() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ current: 1 })
    }
    this.syncOrderedState()
  },

  syncOrderedState() {
    if (this.data.chartList.length === 0) return
    const orderedIds = wx.getStorageSync('orderedSongIds') || []
    const chartList = this.data.chartList.map(item => ({
      ...item,
      ordered: orderedIds.includes(item.id)
    }))
    this.setData({ chartList })
  },

  fetchDailyChart() {
    this.setData({ loading: true })
    api.request({ url: '/charts/daily' }).then(res => {
      const chartList = (res || []).map((item, index) => ({
        id: item.id,
        rank: index + 1,
        name: item.title || '未知歌曲',
        artist: item.artist || '未知歌手',
        album: item.genre || '',
        cover: api.toMediaUrl(item.coverUrl || ''),
        coverOk: !!item.coverUrl,
        coverColor: getColorById(item.id),
        duration: item.duration || 240,
        playCount: this.formatPlayCount(item.playCount || 0)
      }))
      this.setData({ chartList, loading: false })
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    })
  },

  fetchWeeklyChart() {
    this.setData({ loading: true })
    api.request({ url: '/charts/weekly' }).then(res => {
      const chartList = (res || []).map((item, index) => ({
        id: item.id,
        rank: index + 1,
        name: item.title || '未知歌曲',
        artist: item.artist || '未知歌手',
        album: item.genre || '',
        cover: api.toMediaUrl(item.coverUrl || ''),
        coverOk: !!item.coverUrl,
        coverColor: getColorById(item.id),
        duration: item.duration || 240,
        playCount: this.formatPlayCount(item.playCount || 0)
      }))
      this.setData({ chartList, loading: false })
    }).catch(() => {
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败', icon: 'none' })
    })
  },

  formatPlayCount(count) {
    if (count >= 10000) {
      return (count / 10000).toFixed(1) + '万'
    } else if (count >= 1000) {
      return (count / 1000).toFixed(0) + 'K'
    }
    return count.toString()
  },

  toggleTab(e) {
    const index = e.currentTarget.dataset.index
    this.setData({ activeTabIndex: index })
    if (index === 0) {
      this.fetchDailyChart()
    } else {
      this.fetchWeeklyChart()
    }
  },

  onCoverError(e) {
    const id = e.currentTarget.dataset.id
    const chartList = this.data.chartList.map(item => {
      if (item.id === id) {
        return { ...item, coverOk: false }
      }
      return item
    })
    this.setData({ chartList })
  },

  orderSong(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.chartList.find(item => item.id === id)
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
            const chartList = this.data.chartList.map(item => {
              if (item.id === id) return { ...item, ordered: false }
              return item
            })
            this.setData({ chartList })
            wx.showToast({ title: '已取消点歌', icon: 'success' })
            this.updateOrderedStorage(id, false)
            this.notifyQueueUpdate()
          }).catch(() => {
            wx.showToast({ title: '取消失败', icon: 'none' })
          })
        } else {
          const chartList = this.data.chartList.map(item => {
            if (item.id === id) return { ...item, ordered: false }
            return item
          })
          this.setData({ chartList })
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
          const chartList = this.data.chartList.map(item => {
            if (item.id === id) return { ...item, ordered: true }
            return item
          })
          this.setData({ chartList })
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

  goToDetail(e) {
    const id = e.currentTarget.dataset.id
    const song = this.data.chartList.find(item => item.id === id)
    if (!song) {
      wx.showToast({ title: '数据错误', icon: 'none' })
      return
    }
    wx.navigateTo({
      url: '/pages/detail/detail?songData=' + encodeURIComponent(JSON.stringify(song))
    })
  },

  goToList() {
    wx.switchTab({ url: '/pages/list/list' })
  },

  openMenu() {
    wx.showToast({ title: '打开菜单', icon: 'none' })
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
        const chartList = this.data.chartList.map(item => {
          if (item.id === id) return { ...item, ordered: true }
          return item
        })
        this.setData({ chartList, pendingOrderSongId: 0 })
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