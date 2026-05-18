import { ref } from 'vue'
import { roomApi } from '@/api'
import type { Song } from '@/types'

export function useSongOrder() {
  const ordering = ref(false)

  async function orderSong(song: Song) {
    if (ordering.value) return
    ordering.value = true
    try {
      // backend finds the user's room automatically and auto-plays if nothing is playing
      await roomApi.orderSong(song.id, 0)
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || '点歌失败'
      alert(msg)
    } finally {
      ordering.value = false
    }
  }

  return { orderSong, ordering }
}
