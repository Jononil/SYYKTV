<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { roomApi, chatApi } from '@/api'
import { usePlayerStore } from '@/stores/player'
import { useAuthStore } from '@/stores/auth'
import type { RoomInfo, PlayQueueItem } from '@/types'
import { useToast } from '@/composables/useToast'

// Toast
const { toastMsg, showToast } = useToast()

const player = usePlayerStore()
const auth = useAuthStore()
const router = useRouter()

const API_BASE = import.meta.env.VITE_API_BASE_URL?.replace(/\/api$/, '') || 'https://localhost:5001'

const roomInfo = ref<RoomInfo | null>(null)
const queue = ref<PlayQueueItem[]>([])

// Join room state
const joinRoomCode = ref('')
const joinError = ref('')

async function handleJoinRoom() {
  joinError.value = ''
  if (!joinRoomCode.value || joinRoomCode.value.length < 4) {
    joinError.value = '请输入有效的房间码'
    return
  }
  try {
    const { data } = await roomApi.joinByCode(joinRoomCode.value.toUpperCase())
    auth.setCurrentRoomId(data.roomId)
    await loadRoom()
    await loadQueue()
    await loadChatMessages()
  } catch (err: any) {
    joinError.value = err.response?.data?.message || '房间不存在或已关闭'
  }
}

// Chat state
const chatMessages = ref<{ nickname: string; message: string; timestamp: string }[]>([])
const chatInput = ref('')
const chatContainer = ref<HTMLElement | null>(null)
let chatPollTimer: ReturnType<typeof setInterval> | null = null

const progressPercent = computed(() => {
  if (player.duration <= 0) return 0
  return (player.currentTime / player.duration) * 100
})

async function loadRoom() {
  try {
    const { data } = await roomApi.getCurrent(auth.currentRoomId)
    // Sync playback state from server
    player.syncFromServer(data.nowPlaying, data.isPaused ?? false)
    // Only update if data actually changed (prevents re-render flash on poll)
    const prev = roomInfo.value
    if (prev && prev.roomId === data.roomId && prev.roomCode === data.roomCode && prev.songsQueued === data.songsQueued && prev.onlineUsers === data.onlineUsers && prev.isPaused === data.isPaused) return
    roomInfo.value = data
  } catch (err: any) {
    console.error('loadRoom: error =', err.response?.status, err.response?.data)
    roomInfo.value = { roomId: 0, roomCode: 'N/A', songsQueued: 0, onlineUsers: 0 }
  }
}

async function loadQueue() {
  const { data } = await roomApi.getQueue()

  // Only update if queue actually changed (prevents re-render flash on poll)
  if (data.length === queue.value.length && data.every((d, i) => d.id === queue.value[i].id && d.songId === queue.value[i].songId)) {
    // Queue unchanged, still sync player store in case it was cleared
    player.loadQueue(data.map(item => ({ songId: item.songId, title: item.songTitle, artist: item.artist, coverUrl: item.coverUrl, mediaUrl: item.mediaUrl })))
    return
  }

  queue.value = data

  player.loadQueue(
    data.map(item => ({
      songId: item.songId,
      title: item.songTitle,
      artist: item.artist,
      coverUrl: item.coverUrl,
      mediaUrl: item.mediaUrl,
    }))
  )
}

async function removeFromQueue(queueId: number) {
  const item = queue.value.find(q => q.id === queueId)
  await roomApi.removeFromQueue(queueId)
  queue.value = queue.value.filter(q => q.id !== queueId)

  if (item && player.currentTrack?.songId === item.songId) {
    player.loadQueue(
      queue.value.map(q => ({
        songId: q.songId,
        title: q.songTitle,
        artist: q.artist,
        coverUrl: q.coverUrl,
        mediaUrl: q.mediaUrl,
      }))
    )
  }
}

async function playSong(songId: number) {
  const item = queue.value.find(q => q.songId === songId)
  if (!item) return
  try {
    await roomApi.playSong(item.id)
    // Playback will sync on next poll via loadRoom → syncFromServer
  } catch (err: any) {
    showToast(err.response?.data?.message || '播放失败')
  }
}

async function sendChatMessage() {
  if (!chatInput.value.trim()) return
  if (!roomInfo.value || roomInfo.value.roomId <= 0) {
    showToast('未加入房间，无法发送消息')
    return
  }
  const msg = chatInput.value.trim()
  try {
    await chatApi.sendMessage(roomInfo.value.roomId, msg)
    chatInput.value = ''
    await loadChatMessages()
  } catch (err: any) {
    console.error('发送消息失败:', err)
    showToast('发送失败: ' + (err.message || '未知错误'))
  }
}

async function loadChatMessages() {
  if (!roomInfo.value || roomInfo.value.roomId <= 0) return
  try {
    const { data } = await chatApi.getMessages(roomInfo.value.roomId)
    const mapped = data.map(m => ({ nickname: m.nickname, message: m.message, timestamp: m.timestamp }))
    // Only update if messages actually changed
    if (mapped.length === chatMessages.value.length && mapped.every((m, i) => m.message === chatMessages.value[i].message && m.timestamp === chatMessages.value[i].timestamp)) return
    chatMessages.value = mapped
    scrollToChatBottom()
  } catch { /* ignore */ }
}

async function handleSkip() {
  try {
    await roomApi.skipSong()
  } catch (err: any) {
    showToast(err.response?.data?.message || '切歌失败')
  }
}

function scrollToChatBottom() {
  nextTick(() => {
    if (chatContainer.value) {
      chatContainer.value.scrollTop = chatContainer.value.scrollHeight
    }
  })
}

async function leaveCurrentRoom() {
  if (!roomInfo.value || roomInfo.value.roomId <= 0) return
  try {
    await roomApi.leaveRoom(roomInfo.value.roomId)
    router.push('/explore')
  } catch (err: any) {
    console.error('退出房间失败:', err)
  }
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
}

onMounted(async () => {
  // When a song ends locally, tell the server to skip
  player.setOnSongEnded(async () => {
    try { await roomApi.skipSong() } catch { /* ignore */ }
  })
  // When user clicks play/pause, tell the server
  player.setOnTogglePause(async (isPaused: boolean) => {
    try { await roomApi.togglePause(isPaused) } catch { /* ignore */ }
  })

  await loadRoom()
  await loadQueue()
  await loadChatMessages()
  // Poll every 2 seconds
  chatPollTimer = setInterval(() => {
    loadChatMessages()
    loadQueue()
    loadRoom()
  }, 2000)
})

onUnmounted(() => {
  if (chatPollTimer) {
    clearInterval(chatPollTimer)
    chatPollTimer = null
  }
  player.setOnSongEnded(null)
  player.setOnTogglePause(null)
})
</script>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -20px);
}
</style>

<template>
  <!-- Not in a room -->
  <div v-if="!roomInfo || roomInfo.roomId <= 0" class="flex flex-col items-center justify-center min-h-[60vh] gap-6">
    <div class="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center">
      <span class="material-symbols-outlined text-5xl text-primary">meeting_room</span>
    </div>
    <h2 class="text-2xl font-bold text-on-surface">你还没加入任何房间</h2>
    <p class="text-on-surface-variant">输入房间码加入已有房间</p>
    <div class="flex gap-2 w-80">
      <input
        v-model="joinRoomCode"
        type="text"
        placeholder="6位房间码"
        maxlength="6"
        class="flex-1 bg-surface-container-high border-none rounded-lg py-3 px-4 text-lg text-on-surface font-mono tracking-widest text-center placeholder:text-on-surface-variant/50 focus:ring-2 focus:ring-primary/30 focus:outline-none uppercase"
      />
      <button
        @click="handleJoinRoom"
        class="px-6 py-3 bg-primary text-on-primary rounded-lg font-semibold hover:opacity-90 transition-opacity press-scale"
      >
        加入
      </button>
    </div>
    <p v-if="joinError" class="text-error text-sm">{{ joinError }}</p>
  </div>

  <!-- In a room -->
  <div v-else class="flex gap-8">
    <!-- Left: Room content -->
    <div class="flex-1">
      <!-- Header Section -->
      <div class="mb-10">
        <div class="flex items-center justify-between mb-4">
          <h1 class="text-4xl font-extrabold tracking-tight text-on-surface">当前房间</h1>
          <button
            @click="leaveCurrentRoom"
            class="flex items-center gap-2 px-4 py-2 text-sm font-medium text-error bg-error/10 hover:bg-error/20 rounded-full transition-colors press-scale"
          >
            <span class="material-symbols-outlined text-lg">logout</span>
            退出房间
          </button>
        </div>
        <div class="flex gap-8 text-sm font-medium text-on-surface-variant">
          <span v-if="roomInfo" class="flex items-center gap-2 bg-surface-container-low px-4 py-2 rounded-full">
            <span class="material-symbols-outlined text-sm">label</span> 房间码: {{ roomInfo.roomCode }}
          </span>
          <span v-if="roomInfo" class="flex items-center gap-2 bg-surface-container-low px-4 py-2 rounded-full">
            <span class="material-symbols-outlined text-sm">group</span> 在线: {{ roomInfo.onlineUsers }} 人
          </span>
          <span class="flex items-center gap-2 bg-surface-container-low px-4 py-2 rounded-full">
            <span class="material-symbols-outlined text-sm">format_list_bulleted</span> 已点歌曲: {{ queue.length }}
          </span>
        </div>
      </div>

      <!-- Now Playing hero card -->
      <div v-if="player.currentTrack" class="bg-surface-container-lowest rounded-xl p-8 shadow-sm flex gap-8 items-center mb-10">
        <img
          :src="API_BASE + player.currentTrack.coverUrl"
          class="w-48 h-48 rounded flex-shrink-0 object-cover cursor-pointer transition-transform duration-200 hover:scale-[2.5] hover:shadow-lg hover:z-10 relative"
          :alt="player.currentTrack.title"
          @error="($event.target as HTMLImageElement).src = API_BASE + '/uploads/covers/default.jpg'"
        />
        <div class="flex-grow">
          <div class="flex justify-between items-start mb-6">
            <div>
              <h2 class="text-3xl font-bold mb-1">{{ player.currentTrack.title }}</h2>
              <p class="text-on-surface-variant">{{ player.currentTrack.artist }}</p>
            </div>
            <button
              class="p-3 bg-primary text-white rounded-full hover:opacity-90 transition-opacity flex items-center gap-2 px-6 font-bold"
              @click="handleSkip"
              :class="{ 'opacity-30 pointer-events-none': player.queue.length <= 1 }"
            >
              <span class="material-symbols-outlined">skip_next</span> 切歌
            </button>
          </div>
          <!-- Progress Bar -->
          <div class="space-y-2">
            <div class="h-1.5 w-full bg-surface-container rounded-full overflow-hidden">
              <div class="h-full bg-primary rounded-full transition-all" :style="{ width: progressPercent + '%' }"></div>
            </div>
            <div class="flex justify-between text-xs font-bold text-slate-400 tracking-widest">
              <span>{{ formatTime(player.currentTime) }}</span>
              <span>{{ formatTime(player.duration) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Empty now-playing state -->
      <div v-else class="bg-surface-container-lowest rounded-xl p-8 shadow-sm flex gap-8 items-center mb-10">
        <div class="w-48 h-48 bg-slate-100 rounded-lg flex-shrink-0 flex items-center justify-center">
          <span class="material-symbols-outlined text-6xl text-slate-300">music_off</span>
        </div>
        <div>
          <h2 class="text-2xl font-bold text-slate-400 mb-2">未在播放</h2>
          <p class="text-slate-400">在歌曲列表中点歌开始播放</p>
        </div>
      </div>

      <!-- Queue section -->
      <h3 class="text-xl font-bold px-2 mb-4">播放列表</h3>
      <div class="bg-surface-container-lowest rounded-xl overflow-hidden">
        <div
          v-for="(item, index) in queue"
          :key="item.id"
          class="flex items-center px-8 py-6 hover:bg-surface-container-low transition-colors group cursor-pointer"
          :class="{ 'bg-primary/5': player.currentTrack?.songId === item.songId }"
          @click="playSong(item.songId)"
        >
          <span
            class="w-8 font-bold"
            :class="player.currentTrack?.songId === item.songId ? 'text-primary' : 'text-slate-400'"
          >
            <span v-if="player.currentTrack?.songId === item.songId && player.isPlaying" class="material-symbols-outlined text-sm align-middle">equalizer</span>
            <span v-else>{{ String(index + 1).padStart(2, '0') }}</span>
          </span>
          <img
            :src="API_BASE + item.coverUrl"
            class="w-12 h-12 rounded flex-shrink-0 object-cover mx-6 cursor-pointer transition-transform duration-200 hover:scale-[2.5] hover:shadow-lg hover:z-10 relative"
            :alt="item.songTitle"
            @error="($event.target as HTMLImageElement).src = API_BASE + '/uploads/covers/default.jpg'"
          />
          <div class="flex-grow grid grid-cols-3 items-center">
            <span class="font-bold" :class="{ 'text-primary': player.currentTrack?.songId === item.songId }">{{ item.songTitle }}</span>
            <span class="text-on-surface-variant">{{ item.artist }}</span>
            <div class="flex items-center justify-between">
              <span class="text-sm text-slate-400">点播者: {{ item.orderedBy }}</span>
              <button
                @click.stop="removeFromQueue(item.id)"
                class="text-error hover:scale-110 transition-transform opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <span class="material-symbols-outlined">delete</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Empty state -->
      <div v-if="queue.length === 0" class="text-center py-20">
        <span class="material-symbols-outlined text-6xl text-surface-container-highest">queue_music</span>
        <p class="text-on-surface-variant mt-4">播放列表为空</p>
      </div>
    </div>

    <!-- Right: Chat panel -->
    <div class="w-80 flex-shrink-0 bg-surface-container-lowest rounded-xl shadow-sm flex flex-col" style="height: calc(100vh - 200px)">
      <div class="p-4 border-b border-surface-container-highest">
        <h3 class="font-bold text-on-surface flex items-center gap-2">
          <span class="material-symbols-outlined text-primary text-xl">chat</span>
          实时聊天
        </h3>
      </div>
      <!-- Messages -->
      <div ref="chatContainer" class="flex-1 overflow-y-auto p-4 space-y-3">
        <div v-for="(msg, i) in chatMessages" :key="i" class="text-sm">
          <div v-if="msg.nickname === '系统'" class="text-center text-xs text-on-surface-variant/60 py-1">
            {{ msg.message }}
          </div>
          <div v-else class="flex flex-col">
            <div class="flex items-center gap-2 mb-0.5">
              <span class="font-semibold text-primary text-xs">{{ msg.nickname }}</span>
              <span class="text-[10px] text-on-surface-variant/50">{{ msg.timestamp }}</span>
            </div>
            <p class="text-on-surface bg-surface-container-high rounded-lg px-3 py-2 inline-block max-w-[90%]">{{ msg.message }}</p>
          </div>
        </div>
        <div v-if="chatMessages.length === 0" class="text-center text-xs text-on-surface-variant/50 py-8">
          还没有消息，来说点什么吧
        </div>
      </div>
      <!-- Input -->
      <div class="p-3 border-t border-surface-container-highest">
        <form @submit.prevent="sendChatMessage" class="flex gap-2">
          <input
            v-model="chatInput"
            type="text"
            placeholder="发消息..."
            maxlength="200"
            class="flex-1 bg-surface-container-high border-none rounded-lg py-2.5 px-3 text-sm text-on-surface placeholder:text-on-surface-variant/50 focus:ring-2 focus:ring-primary/30 focus:outline-none"
          />
          <button
            type="submit"
            class="px-4 py-2.5 bg-primary text-on-primary rounded-lg text-sm font-medium hover:opacity-90 transition-opacity"
          >
            <span class="material-symbols-outlined text-lg">send</span>
          </button>
        </form>
      </div>
    </div>

    <!-- Toast -->
    <Transition name="toast">
      <div v-if="toastMsg" class="fixed top-8 left-1/2 -translate-x-1/2 z-[100] bg-error text-on-error px-6 py-3 rounded-xl shadow-lg text-sm font-medium">
        {{ toastMsg }}
      </div>
    </Transition>
  </div>
</template>
