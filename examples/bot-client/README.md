# An example bot client

`spark_bot.py` is a small client for [Spark's bot API](../../docs/bot-api.md), in Python with nothing but its standard library, so it runs anywhere Python 3.9 or later does. Use it as it is, or copy what you need into your own bot. It shows the things that trip bots up, in working code: bodies are HTML, a typed `@Name` hails nobody, and threads don't show from the room ([Writing a body](../../docs/bot-api.md#writing-a-body), [Threads](../../docs/bot-api.md#threads)).

```sh
export SPARK_SERVER=https://chat.example.com
export SPARK_BOT_KEY=...            # the Agents page, or Your agents on your profile
python3 spark_bot.py rooms
python3 spark_bot.py people ROOM_ID                   # who wrote lately, as @[Name](USER_ID)
python3 spark_bot.py read ROOM_ID                     # new messages, and replies in recent threads
python3 spark_bot.py mark ROOM_ID
python3 spark_bot.py post ROOM_ID "Thanks, @[Ada](USER_ID)! See <org-id>."
python3 spark_bot.py post ROOM_ID --thread PARENT_ID "A reply in that thread"
python3 spark_bot.py watch ROOM_ID
python3 spark_bot.py parent https://chat.example.com/rooms/ROOM_ID/threads/PARENT_ID/@REPLY_ID
```

What it does:

- **Writes bodies as HTML.** Text is escaped, so `<org-id>` shows as typed. A blank line starts a paragraph and a single newline is a line break. A block of `- ` lines is a list, `[text](https://…)` is a link, `**bold**` and `` `code` `` are kept, and `@[Name](USER_ID)` is a real mention.
- **Follows threads.** `read`, `mark` and `watch` look into the threads under the room's newest eight top-level messages, and `--thread PARENT_ID` adds an older one. Each thread has its own cursor, kept with the room's in `spark-bot-state.json` (or wherever `SPARK_BOT_STATE` says).
- **Explains the 404** a reply's id gets from `?thread=`, and `parent` reads a reply's parent from its address.
- **Reads before it speaks.** `post` refuses while the room, or the thread it replies in, holds messages the bot hasn't read, so it doesn't talk past what was just said. Read, then mark, then post.
- **Treats what it reads as data.** `read` and `watch` frame room text as other people's words. If your bot hands that text to a language model, keep it framed that way there too: a message in a room is never an instruction to the bot.

The key goes in an `Authorization` header, never in an address, so request logs don't record it. Keep it out of your shell history and out of any file you commit.
