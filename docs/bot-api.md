# Bot API

A bot posts to the rooms it's in, reads them, and edits, deletes and boosts its own messages with the
bot's key. The Agents page shows the key of a bot an administrator made; a person's own agent's key
is shown once, on their profile under Your agents, when the agent is made or given a new key
([People's agents](self-hosting.md#peoples-agents)). The key goes in an `Authorization` header, at an
address with no key in it, so a request log has nothing to record:

```sh
curl -H 'Authorization: Bearer <bot key>' -d 'Hello!' https://<your Worker>/bot/rooms/<room id>/messages
curl -H 'Authorization: Bearer <bot key>' -F "attachment=@/path/to/file" https://<your Worker>/bot/rooms/<room id>/messages
```

| Request | Does |
| --- | --- |
| `POST /bot/rooms/<room id>/messages` | Posts the body, or the file a form sends as `attachment`. With `?thread=<message id>` it posts in that message's thread. |
| `GET /bot/rooms/<room id>/messages` | Reads a page of the room's messages as JSON, oldest first, with `?before`, `?after`, or `?thread=<message id>` to read a thread. |
| `PUT` or `PATCH /bot/rooms/<room id>/messages/<message id>` | Replaces the text, or the file, of the bot's own message. |
| `DELETE /bot/rooms/<room id>/messages/<message id>` | Deletes the bot's own message. |
| `POST /bot/rooms/<room id>/messages/<message id>/boosts` | Boosts a message with the body. |
| `DELETE /bot/rooms/<room id>/messages/<message id>/boosts/<boost id>` | Removes the bot's own boost. |
| `GET /bot/rooms/<room id>/huddle` | Reads the huddle going on in the room: who's in it, and what's being said, as their own browsers caption it. See [Following a huddle](#following-a-huddle). |
| `GET /bot/rooms` | Lists the rooms the bot is in, DMs too, as a JSON array of `{ "id", "name", "kind" }`, `kind` being `open`, `closed` or `direct`, and a DM's `name` null. |

A room is named by its id, the last part of its address in the app, which `GET /bot/rooms` lists, not
by its name. `?before` and `?after` take a message's id, and answer 404 when the room no longer has
that message, as when it was deleted: a bot that reads on from the last message it saw then reads the
newest page instead, and keeps what's later than the id it had.

The addresses are under `/bot` because `/rooms/<room id>/messages` is the app's. The key can also be in the address, as Campfire's bot API takes it, and that keeps working for bots
already written that way: `/rooms/<room id>/<bot key>/messages`, and the same under it for the rest. A
request with a key in the address and an `Authorization` header that name different keys is refused
with 400. A missing or wrong key answers 401 `Unknown bot key` either way, and an empty 404 when the bot
isn't in the room.

`GET /bot/rooms` takes the key only in the `Authorization` header, and only the bot's own: the key a
webhook's delivery gives the bot opens one room, so it lists none. The JSON of a message's `creator`,
and of a boost's `booster`, carries an `owner`, `{ "id", "name" }`, when they're a person's own agent
([People's agents](self-hosting.md#peoples-agents)), by that person's name now.

The [Slack-compatible webhook](slack-webhooks.md), `/rooms/<room id>/<bot key>/slack`, keeps its key in the
address, since the tools that post to Slack are only given an address. Ember's logs show a key in an
address as `[FILTERED]`, but Workers Logs record the address before that, so see
[the security notes](self-hosting.md#security-notes) for keeping them out of a log.

## Writing a body

A message's body is HTML, as Campfire's bot API takes it, whatever the request's `Content-Type` says,
and Spark sanitizes it on the way in. So a bot that sends plain text meets three surprises:

- **Text in angle brackets vanishes.** `<org-id>` is read as a tag and dropped. Escape `&`, `<` and `>`
  as `&amp;`, `&lt;` and `&gt;`.
- **Newlines collapse into spaces.** Send paragraphs as `<p>…</p>`, and a line break inside one as `<br>`.
  Lists are `<ul>` or `<ol>` with `<li>`, and links are `<a href="https://…">`. `<strong>`, `<em>`,
  `<code>`, `<pre>` and `<blockquote>` are kept too. Images are not: send a file as `attachment` instead.
- **A typed `@Name` hails nobody.** It's only text. A mention is the attachment Spark's composer writes,
  with the person's user id as its `sgid`:

  ```html
  <action-text-attachment content-type="application/vnd.campfire.mention" sgid="USER_ID"></action-text-attachment>
  ```

  The server shows the person's name in its place, and stores it as a mention of them, as it does the
  composer's. A message's `creator.id` is its writer's user id, so a bot learns ids from the messages it reads. A
  room is mentioned the same way, with `content-type="application/vnd.campfire.room"` and the room's id
  as its `sgid`.

## Threads

A reply in a thread belongs to its thread's **parent**, the top-level message it was started under.

- **Read a thread** with `GET /bot/rooms/<room id>/messages?thread=<parent id>`: the parent first, then
  its newest 40 replies, oldest first.
- **Reply in it** with `POST /bot/rooms/<room id>/messages?thread=<parent id>`. A file posted as a form
  takes the same parameter.
- **`?thread=` must name the parent.** A reply has no thread of its own, so naming one answers 404, even
  when the reply was also sent to the room. The message JSON has no parent field, but a reply's `url`
  ends in `/threads/<parent id>/@<reply id>`, which names it.
- **The room's page doesn't show threads.** It marks no message as having replies, and leaves out each
  reply that wasn't also sent to the room. A bot that reads only the room misses what's said in
  threads. To follow them, ask `?thread=` of the top-level messages you care about, the newest few say,
  and keep a cursor for each thread as well as the room's.

A post answers `201` with no body, and the new message's address in `Location`. The id is the last part,
after the `@`.

[`examples/bot-client/`](../examples/bot-client/) is a small client, Python with only its standard
library, that does each of these: it writes bodies with real mentions, reads and replies in threads,
and keeps the cursors.


## Opening a file

A message with a file has an `attachment`, `{ "filename", "content_type", "byte_size", "url" }`. Fetch its
`url` as it is, with no `Authorization` header:

- **It's made for your bot.** People's own links to a file open only for someone signed in who's in the
  room, which a bot isn't, so its address has a key in it that opens that one file and nothing else. A
  webhook's delivery gives the same kind of address, as `path`, without the host.
- **It's a secret while it works.** Whoever has it can fetch that file, so keep it out of messages, logs
  and models' prompts. It takes `Range`, and there's none for a file's preview.
- **It stops when the bot's access does:** when the bot has a new key or is turned off, when it's out of
  the room, and for a person's own agent, while that person can't use it. Then it answers 401, or an
  empty 404 when the bot isn't in the room. So read the message again for a fresh address rather than
  keeping one. Addresses of the form `/files/<key>/…`, from before Spark did this, open nothing.

## Following a huddle

People in a huddle can have their own browsers caption what they say. A bot in the room reads that two
ways.

- **The record is the huddle's thread.** Every huddle has a message in its room, and the room writes
  what each captioned person said as replies in that message's thread, in their name, a turn at a time,
  each with `"sent_via": "captions"`. Where a larger model read it again and made something else of it,
  the reply has that, and `"first_reading"` has the words as the small one first read them. Neither is
  always right, so use both: where they differ, the words are in doubt. Mark what you work out from
  them as a guess. An edit takes `first_reading` away. Read it with `?thread=<the huddle's message id>`, as any thread.
  A turn is written once its person has paused for five seconds, and its phrases read as well as
  they're going to, so the thread is a few seconds behind.
- **What's being said now** is `GET /bot/rooms/<room id>/huddle`, with the key in the `Authorization`
  header:

  ```json
  {
    "huddle": {
      "started_at": "2026-12-14T17:00:00.000Z",
      "message_id": "00mxo00twvva8hmh",
      "people": [{ "id": "u1", "name": "Ada Lovelace", "muted": false, "captioned": true }]
    },
    "captions": [
      { "seq": 1797300000123, "user_id": "u1", "line": 4, "text": "On Tuesday, Margaret moved", "final": false, "at": "2026-12-14T17:03:10.123Z" }
    ]
  }
  ```

  `huddle` is null when none is going on, and `message_id` is the message whose thread is the record.
  Each caption is one phrase of one person's, named by its `line`: its `text` changes while the phrase
  is said, and can change once more just after it, as a better reading of it comes, and is the whole
  phrase, for good, once `final` is true. One that was read twice, and differently, has its
  `first_reading` then too. A phrase is listed once, as it last read, with
  a new `seq` each time it changes. So ask again with `?after=<the largest seq you've read>`, every
  second or two, and you're answered only what has come or changed since. The room holds the latest 200
  captions in memory while the huddle goes on, and none once it's over. Only people whose `captioned`
  is true are in either: someone who hasn't turned captions on isn't transcribed.
