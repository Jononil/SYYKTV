using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using backend.DTOs;
using backend.Repositories;
using backend.Services;
using backend.Models;
using Dapper;
using Microsoft.Data.SqlClient;

namespace backend.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class RoomController : ControllerBase
{
    private readonly IPlayQueueRepository _queueRepo;
    private readonly RoomService _roomService;
    private readonly string _connStr;

    public RoomController(IPlayQueueRepository queueRepo, RoomService roomService, string connStr)
    {
        _queueRepo = queueRepo;
        _roomService = roomService;
        _connStr = connStr;
    }

    [HttpGet("current")]
    public async Task<IActionResult> GetCurrent([FromQuery] int? roomId)
    {
        using var conn = new SqlConnection(_connStr);

        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "0");

        Room? room = null;

        // If roomId provided, verify user is actually in that room
        if (roomId.HasValue && roomId.Value > 0)
        {
            var isInRoom = await conn.ExecuteScalarAsync<bool>(
                "SELECT COUNT(1) FROM RoomUsers WHERE RoomId = @RoomId AND UserId = @UserId",
                new { RoomId = roomId.Value, UserId = userId });
            if (isInRoom)
            {
                room = await conn.QuerySingleOrDefaultAsync<Room>(
                    "SELECT * FROM Rooms WHERE Id = @Id AND Status != 'closed'",
                    new { Id = roomId.Value });
            }
        }

        // Fallback: find any room the user is in
        if (room == null)
        {
            room = await conn.QuerySingleOrDefaultAsync<Room>(
                @"SELECT r.* FROM Rooms r
                  INNER JOIN RoomUsers ru ON ru.RoomId = r.Id
                  WHERE ru.UserId = @UserId AND r.Status != 'closed'",
                new { UserId = userId });
        }

        if (room == null) return Ok(new { roomCode = "N/A", roomId = 0, songsQueued = 0, onlineUsers = 0, nowPlaying = (object?)null });

        // Sync user count to fix stale entries
        await _roomService.SyncUserCountAsync(room.Id);
        room = await _roomService.GetByIdAsync(room.Id);

        var queueCount = await conn.ExecuteScalarAsync<int>(
            "SELECT COUNT(*) FROM PlayQueue WHERE RoomId = @RoomId AND Status = 'queued'",
            new { RoomId = room!.Id });

        // Get current playing song
        var playing = await _queueRepo.GetCurrentPlayingAsync(room.Id);
        object? nowPlaying = null;
        if (playing != null)
        {
            nowPlaying = new
            {
                queueId = playing.Id,
                songId = playing.SongId,
                songTitle = playing.SongTitle,
                artist = playing.Artist,
                coverUrl = playing.CoverUrl,
                mediaUrl = playing.MediaUrl,
                startedAt = playing.StartedAt,
            };
        }

        return Ok(new
        {
            roomId = room.Id,
            roomCode = room.RoomCode,
            songsQueued = queueCount,
            onlineUsers = room.CurrentUsers,
            isPaused = room.IsPaused,
            nowPlaying
        });
    }

    [HttpGet("queue")]
    public async Task<IActionResult> GetQueue()
    {
        using var conn = new SqlConnection(_connStr);
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "0");

        // Only return queue for a room the user is actually in
        var roomId = await conn.ExecuteScalarAsync<int>(
            @"SELECT TOP 1 ru.RoomId FROM RoomUsers ru
              INNER JOIN Rooms r ON r.Id = ru.RoomId AND r.Status != 'closed'
              WHERE ru.UserId = @UserId",
            new { UserId = userId });
        if (roomId == 0)
            return Ok(Array.Empty<object>());

        var queue = await _queueRepo.GetByRoomIdAsync(roomId);
        return Ok(queue);
    }

    [HttpPost("queue")]
    public async Task<IActionResult> AddToQueue([FromBody] OrderSongRequest request)
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "0");
        using var conn = new SqlConnection(_connStr);

        // Find the room the user is actually in
        var roomId = await conn.ExecuteScalarAsync<int>(
            @"SELECT TOP 1 ru.RoomId FROM RoomUsers ru
              INNER JOIN Rooms r ON r.Id = ru.RoomId AND r.Status != 'closed'
              WHERE ru.UserId = @UserId",
            new { UserId = userId });
        if (roomId <= 0) return BadRequest(new { message = "请先加入房间再点歌" });

        var songExists = await conn.ExecuteScalarAsync<bool>(
            "SELECT COUNT(1) FROM Songs WHERE Id = @Id AND Status = 'active'",
            new { Id = request.SongId });
        if (!songExists) return BadRequest(new { message = "歌曲不存在或已下架" });

        // Check if song is already in queue (not yet played)
        var alreadyQueued = await conn.ExecuteScalarAsync<bool>(
            "SELECT COUNT(1) FROM PlayQueue WHERE RoomId = @RoomId AND SongId = @SongId AND Status = 'queued'",
            new { RoomId = roomId, SongId = request.SongId });
        if (alreadyQueued) return BadRequest(new { message = "这首歌已经在播放列表中了" });

        var item = new PlayQueueItem
        {
            RoomId = roomId,
            SongId = request.SongId,
            OrderedByUserId = userId,
        };
        var id = await _queueRepo.AddAsync(item);

        // Auto-play if nothing is currently playing
        var currentPlaying = await _queueRepo.GetCurrentPlayingAsync(roomId);
        if (currentPlaying == null)
        {
            await _queueRepo.PlayAsync(id);
        }

        return Ok(new { id });
    }

    [HttpPost("play")]
    public async Task<IActionResult> PlaySong([FromBody] PlaySongRequest request)
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "0");
        using var conn = new SqlConnection(_connStr);

        // Verify user is in the same room as this queue item
        var itemRoomId = await conn.ExecuteScalarAsync<int>(
            "SELECT RoomId FROM PlayQueue WHERE Id = @Id AND Status IN ('queued', 'playing')",
            new { Id = request.QueueId });
        if (itemRoomId <= 0) return BadRequest(new { message = "歌曲不在播放列表中" });

        var isInRoom = await conn.ExecuteScalarAsync<bool>(
            "SELECT COUNT(1) FROM RoomUsers WHERE RoomId = @RoomId AND UserId = @UserId",
            new { RoomId = itemRoomId, UserId = userId });
        if (!isInRoom) return BadRequest(new { message = "您不在此房间中" });

        await _queueRepo.PlayAsync(request.QueueId);
        return Ok();
    }

    [HttpPost("skip")]
    public async Task<IActionResult> SkipSong()
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "0");
        using var conn = new SqlConnection(_connStr);

        // Find user's room
        var roomId = await conn.ExecuteScalarAsync<int>(
            @"SELECT TOP 1 ru.RoomId FROM RoomUsers ru
              INNER JOIN Rooms r ON r.Id = ru.RoomId AND r.Status != 'closed'
              WHERE ru.UserId = @UserId",
            new { UserId = userId });
        if (roomId <= 0) return BadRequest(new { message = "您不在任何房间中" });

        // Mark current song as played
        var current = await _queueRepo.GetCurrentPlayingAsync(roomId);
        if (current != null)
        {
            await _queueRepo.MarkPlayedAsync(current.Id);
        }

        // Find next song in queue and play it
        var queue = await _queueRepo.GetByRoomIdAsync(roomId);
        var next = queue.FirstOrDefault(q => q.Status == "queued");
        if (next != null)
        {
            await _queueRepo.PlayAsync(next.Id);
        }

        return Ok();
    }

    [HttpPost("pause")]
    public async Task<IActionResult> TogglePause([FromBody] PauseRequest request)
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? "0");
        using var conn = new SqlConnection(_connStr);

        // Find user's room
        var roomId = await conn.ExecuteScalarAsync<int>(
            @"SELECT TOP 1 ru.RoomId FROM RoomUsers ru
              INNER JOIN Rooms r ON r.Id = ru.RoomId AND r.Status != 'closed'
              WHERE ru.UserId = @UserId",
            new { UserId = userId });
        if (roomId <= 0) return BadRequest(new { message = "您不在任何房间中" });

        await conn.ExecuteAsync(
            "UPDATE Rooms SET IsPaused = @IsPaused WHERE Id = @Id",
            new { Id = roomId, IsPaused = request.IsPaused });

        return Ok();
    }

    [HttpPost("queue/reorder")]
    public async Task<IActionResult> ReorderQueue([FromBody] ReorderQueueRequest request)
    {
        await _queueRepo.ReorderAsync(request.OrderedIds);
        return Ok();
    }

    [HttpDelete("queue/{id}")]
    public async Task<IActionResult> RemoveFromQueue(int id)
    {
        await _queueRepo.RemoveAsync(id);
        return Ok();
    }

    [HttpGet("{roomId}/users")]
    public async Task<IActionResult> GetRoomUsers(int roomId)
    {
        var users = await _roomService.GetRoomUsersAsync(roomId);
        return Ok(users);
    }
}
