-- A room's co-owners (OSphera/spark#26), kept by the Workspace (scope "workspace" in src/migrations.ts):
-- members its creator, an administrator or another co-owner named, who can then change the room as its
-- creator can. A row counts only while its person's membership is older than it (room-owners-store.ts),
-- so leaving the room ends it without anything here having to change, and coming back doesn't renew it.
CREATE TABLE IF NOT EXISTS room_owners (
  room_id TEXT NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id),
  named_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
