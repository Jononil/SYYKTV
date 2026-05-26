const api = require('./api')

let socketTask = null
let _wsReady = false
let currentRoomId = 0
let reconnectTimer = null
let listeners = {}

function connect(roomId) {
  if (!roomId || roomId <= 0) return
  currentRoomId = roomId
  disconnect()

  const token = api.getToken()
  if (!token) return

  const wsUrl = api.BASE_URL.replace(/^http/, 'ws') + '/ws/notify?token=' + encodeURIComponent(token) + '&roomId=' + roomId

  socketTask = wx.connectSocket({ url: wsUrl })
  _wsReady = false

  socketTask.onOpen(() => {
    _wsReady = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  })

  socketTask.onMessage((res) => {
    try {
      const msg = JSON.parse(res.data)
      const handlers = listeners[msg.type]
      if (handlers) {
        handlers.forEach(fn => fn(msg.data))
      }
    } catch (e) {}
  })

  socketTask.onClose(() => {
    socketTask = null
    _wsReady = false
    scheduleReconnect()
  })

  socketTask.onError(() => {
    socketTask = null
    _wsReady = false
    scheduleReconnect()
  })
}

function disconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (socketTask) {
    try { socketTask.close({}) } catch (e) {}
    socketTask = null
  }
  _wsReady = false
}

function scheduleReconnect() {
  if (reconnectTimer) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (currentRoomId > 0) {
      connect(currentRoomId)
    }
  }, 3000)
}

function on(eventType, callback) {
  if (!listeners[eventType]) listeners[eventType] = []
  listeners[eventType].push(callback)
}

function off(eventType, callback) {
  if (!listeners[eventType]) return
  if (callback) {
    listeners[eventType] = listeners[eventType].filter(fn => fn !== callback)
  } else {
    listeners[eventType] = []
  }
}

function isConnected() {
  return _wsReady
}

module.exports = { connect, disconnect, on, off, isConnected }
