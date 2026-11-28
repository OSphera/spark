-- Whether GIFs play by themselves in messages for each person, kept by the Workspace (scope "workspace"
-- in src/migrations.ts) with the person, so the switch on their profile holds in every browser they're
-- signed in on (OSphera/spark#23). 1 until they turn it off, which is 0: a GIF then shows its first
-- frame, as it does where the browser asks for reduced motion, and plays once it's opened.
ALTER TABLE users ADD COLUMN play_gifs INTEGER NOT NULL DEFAULT 1;
