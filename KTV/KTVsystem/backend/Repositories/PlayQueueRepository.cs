using Dapper;
using Microsoft.Data.SqlClient;
using backend.Models;

namespace backend.Repositories;

public class PlayQueueRepository : IPlayQueueRepository
{
    private readonly string _connStr;
    public PlayQueueRepository(string connStr) => _connStr = connStr;

    private SqlConnection CreateConnection() => new(_connStr);

    public async Task<List<PlayQueueItem>> GetByRoomIdAsync(int roomId)
    {
        using var conn = CreateConnection();
        var items = await conn.QueryAsync<PlayQueueItem>(
            @"SELECT pq.Id, pq.RoomId, pq.SongId, s.Title AS SongTitle, s.Artist, s.CoverUrl, s.MediaUrl,
                     pq.OrderedByUserId, u.DisplayName AS OrderedBy, pq.SortOrder, pq.Status, pq.CreatedAt, pq.StartedAt
              FROM PlayQueue pq
              INNER JOIN Songs s ON pq.SongId = s.Id
              INNER JOIN Users u ON pq.OrderedByUserId = u.Id
              WHERE pq.RoomId = @RoomId AND pq.Status IN ('queued', 'playing')
              ORDER BY CASE WHEN pq.Status = 'playing' THEN 0 ELSE 1 END, pq.SortOrder ASC",
            new { RoomId = roomId });
        return items.ToList();
    }

    public async Task<int> AddAsync(PlayQueueItem item)
    {
        using var conn = CreateConnection();
        var maxOrder = await conn.ExecuteScalarAsync<int?>(
            "SELECT MAX(SortOrder) FROM PlayQueue WHERE RoomId = @RoomId AND Status = 'queued'",
            new { item.RoomId }) ?? 0;
        item.SortOrder = maxOrder + 1;

        return await conn.ExecuteScalarAsync<int>(
            @"INSERT INTO PlayQueue (RoomId, SongId, OrderedByUserId, SortOrder, Status)
              OUTPUT INSERTED.Id
              VALUES (@RoomId, @SongId, @OrderedByUserId, @SortOrder, 'queued')",
            item);
    }

    public async Task RemoveAsync(int id)
    {
        using var conn = CreateConnection();
        await conn.ExecuteAsync(
            "UPDATE PlayQueue SET Status = 'removed' WHERE Id = @Id",
            new { Id = id });
    }

    public async Task ReorderAsync(int[] orderedIds)
    {
        using var conn = CreateConnection();
        for (int i = 0; i < orderedIds.Length; i++)
        {
            await conn.ExecuteAsync(
                "UPDATE PlayQueue SET SortOrder = @SortOrder WHERE Id = @Id",
                new { Id = orderedIds[i], SortOrder = i + 1 });
        }
    }

    public async Task PlayAsync(int id)
    {
        using var conn = CreateConnection();
        // Get the room id for this queue item
        var roomId = await conn.ExecuteScalarAsync<int>(
            "SELECT RoomId FROM PlayQueue WHERE Id = @Id", new { Id = id });

        // Mark any currently playing song as removed
        await conn.ExecuteAsync(
            "UPDATE PlayQueue SET Status = 'removed' WHERE RoomId = @RoomId AND Status = 'playing'",
            new { RoomId = roomId });

        // Set this item as playing
        await conn.ExecuteAsync(
            "UPDATE PlayQueue SET Status = 'playing', StartedAt = SYSUTCDATETIME() WHERE Id = @Id",
            new { Id = id });
    }

    public async Task MarkPlayedAsync(int id)
    {
        using var conn = CreateConnection();
        await conn.ExecuteAsync(
            "UPDATE PlayQueue SET Status = 'removed' WHERE Id = @Id AND Status = 'playing'",
            new { Id = id });
    }

    public async Task<PlayQueueItem?> GetCurrentPlayingAsync(int roomId)
    {
        using var conn = CreateConnection();
        return await conn.QuerySingleOrDefaultAsync<PlayQueueItem>(
            @"SELECT pq.Id, pq.RoomId, pq.SongId, s.Title AS SongTitle, s.Artist, s.CoverUrl, s.MediaUrl,
                     pq.OrderedByUserId, u.DisplayName AS OrderedBy, pq.SortOrder, pq.Status, pq.CreatedAt, pq.StartedAt
              FROM PlayQueue pq
              INNER JOIN Songs s ON pq.SongId = s.Id
              INNER JOIN Users u ON pq.OrderedByUserId = u.Id
              WHERE pq.RoomId = @RoomId AND pq.Status = 'playing'",
            new { RoomId = roomId });
    }
}
