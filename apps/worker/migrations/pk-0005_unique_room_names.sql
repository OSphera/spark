-- One room to a name (OSphera/spark#28), kept by the Workspace (scope "workspace" in src/migrations.ts):
-- the database refuses a room, not a DM, named as another is, with ASCII letters in either case alike
-- (NOCASE), on creating it or renaming it. room-names.ts checks first, so people hear why.
--
-- Triggers rather than a unique index, so that a workspace that already has two rooms of one name still
-- migrates: they keep their names, and can still be changed in every other way, until someone renames
-- one. A rename that keeps the name, or changes only its case, is allowed.
--
-- They read only rooms.name and rooms.kind, which Ember made before the fork. If Ember ever rebuilds the
-- rooms table (create, copy, drop, rename), these go with the old one and need making again.
CREATE TRIGGER IF NOT EXISTS rooms_unique_name_on_insert
BEFORE INSERT ON rooms
WHEN NEW.kind <> 'direct' AND NEW.name IS NOT NULL
  AND EXISTS (SELECT 1 FROM rooms WHERE kind <> 'direct' AND name = NEW.name COLLATE NOCASE)
BEGIN
  SELECT RAISE(ABORT, 'room name taken');
END;

CREATE TRIGGER IF NOT EXISTS rooms_unique_name_on_update
BEFORE UPDATE OF name, kind ON rooms
WHEN NEW.kind <> 'direct' AND NEW.name IS NOT NULL AND NEW.name IS NOT OLD.name
  AND EXISTS (SELECT 1 FROM rooms WHERE id <> NEW.id AND kind <> 'direct' AND name = NEW.name COLLATE NOCASE)
BEGIN
  SELECT RAISE(ABORT, 'room name taken');
END;
