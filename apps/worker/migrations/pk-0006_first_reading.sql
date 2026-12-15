-- What someone said in a huddle as their computer first read it, where a larger model read it again and
-- made something else of it (scope "room" in src/migrations.ts): the message has the second reading, and
-- this is for the agents in the room, who tell what was said better from the two than from either
-- (src/huddles/transcript.ts). Null for every other message, and from when its text is replaced, as by an
-- edit: what its person took out of it goes from here too.
ALTER TABLE messages ADD COLUMN first_reading TEXT;
