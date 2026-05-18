using backend.Models;

namespace backend.Repositories;

public interface IPlayQueueRepository
{
    Task<List<PlayQueueItem>> GetByRoomIdAsync(int roomId);
    Task<int> AddAsync(PlayQueueItem item);
    Task RemoveAsync(int id);
    Task ReorderAsync(int[] orderedIds);
    Task PlayAsync(int id);
    Task MarkPlayedAsync(int id);
    Task<PlayQueueItem?> GetCurrentPlayingAsync(int roomId);
}
