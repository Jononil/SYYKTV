-- Create ChatMessages table
IF NOT EXISTS (SELECT * FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'ChatMessages')
BEGIN
    CREATE TABLE ChatMessages (
        Id              INT IDENTITY(1,1) PRIMARY KEY,
        RoomId          INT NOT NULL FOREIGN KEY REFERENCES Rooms(Id),
        UserId          INT NOT NULL FOREIGN KEY REFERENCES Users(Id),
        Nickname        NVARCHAR(100) NOT NULL,
        Content         NVARCHAR(500) NOT NULL,
        CreatedAt       DATETIME2 NOT NULL DEFAULT GETUTCDATE()
    );

    CREATE INDEX IX_ChatMessages_RoomId_CreatedAt ON ChatMessages(RoomId, CreatedAt DESC);
END
