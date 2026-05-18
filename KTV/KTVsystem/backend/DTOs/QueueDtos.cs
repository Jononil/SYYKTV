namespace backend.DTOs;

public record ReorderQueueRequest(int[] OrderedIds);
public record OrderSongRequest(int SongId, int RoomId);
public record PlaySongRequest(int QueueId);
public record PauseRequest(bool IsPaused);
