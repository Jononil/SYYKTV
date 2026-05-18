const api = require('./utils/api')

App({
  onLaunch() {
    const token = api.getToken()
    if (token) {
      this.globalData.isLoggedIn = true
    }

    // 全局音频上下文，切页面不中断播放
    this.audioContext = wx.createInnerAudioContext()
    this.audioContext.obeyMuteSwitch = false
  },

  globalData: {
    isLoggedIn: false
  }
})