# Spark and Ember

**From here on, Spark cherry-picks from Ember rather than merging it** (decided 2026-11-22). Spark is a hard fork: once Ember's AI features, Memberful and single sign-on are gone from Spark (OSphera/spark#4, #6), a full merge would mostly be resolving Ember's changes to code Spark no longer has. So whoever syncs reads Ember's log since the last `ember-sync/*` tag, picks the changes Spark wants with `git cherry-pick -x` (which records the Ember commit in each), and adds a line below. The beta.15 merge is the last full one.


Spark is a fork of [Ember](https://github.com/NYLLON-SOFTWARE/ember-cloudflare), and it takes in Ember's changes by merging, never by squashing or rebasing. So git always knows the last Ember commit Spark took in:

```bash
git merge-base main nyllon/main
```

Each sync also leaves an annotated tag, `ember-sync/<Ember version>`, on the Ember commit merged. To see what Ember has done since:

```bash
git diff ember-sync/v0.5.0-beta.14 nyllon/main     # Ember's changes since that sync
git log --oneline ember-sync/v0.5.0-beta.14..nyllon/main
```

Here `nyllon` is the remote for `NYLLON-SOFTWARE/ember-cloudflare`.

## The name

The source goes on saying "Ember" wherever Ember wrote it, so that Ember's changes pick cleanly, and the build writes "Spark" in its place. Don't rename Ember's text by hand, and don't mind a picked change that says "Ember".

- **What it changes.** `apps/worker/scripts/product-name.ts` has the name, the names it replaces (`PRODUCT`), the rule and the exceptions. The rule reads each file with TypeScript's parser, or an HTML one, and changes the whole word "Ember" in strings, templates' text, JSX text and pages' text. It never changes identifiers, import paths, keys, comments, addresses, migrations, or a longer name with a hyphen or an underscore, such as `X-Ember-User`.
- **The web app.** A plugin in `apps/web/vite.config.ts` renames the source as Vite reads it, in `vite build` and in the `vite` dev server.
- **The Worker.** `wrangler.jsonc` has wrangler run `name-worker` before it bundles, which writes the renamed source to `.named-source/` (git ignores it), and `main` is the entry there. So `pnpm build`, `pnpm run deploy`, a bare `wrangler deploy` and `wrangler dev` all say "Spark", and `wrangler dev` writes it again as the source changes. A stack trace's `.named-source/apps/worker/src/index.ts:12` is line 12 of `apps/worker/src/index.ts`. A config of your own needs the same `main` and `build`, and `pnpm run deploy` refuses one without them before it asks Cloudflare anything. Update Spark brings both to a copy whose `wrangler.jsonc` has only its names changed, and merges them into any other.
- **The check.** `pnpm build` ends with `apps/worker/scripts/check-name.ts`, which fails, listing each place, if the built web app or Worker still says "Ember", or if the Worker's bundle lost an `X-Ember-*` header. A deploy also refuses a web app that was built under another name.
- **What it doesn't reach.** What isn't built: the scripts' own output (`pnpm run deploy`, `update-spark.ts`, `pnpm seed`), the Deploy to Cloudflare form's descriptions in `package.json`, and the docs. Names servers have stored stay as they are: a workspace called "Ember" is still called that.
- **Tests.** Unit tests run on the source, so they expect "Ember". The browser tests build with `SPARK_PRODUCT_NAME=Ember`, for the same reason; run `pnpm build` after them.

After a sync, run `pnpm build`. If the check lists a place, either the rule should reach it, or it has to stay: then add it to `EXCEPTIONS` in `product-name.ts` with the reason, as the `constant` that holds it or the `text` around it. Text one side compares with what the other sent, or with what a database holds, is what to look out for: an older tab or server still says "Ember".

A fork of Spark sets `PRODUCT` to its own name and to replace both, such as `{ name: "Flame", replaces: ["Ember", "Spark"] }`, since Spark's own text says "Spark" already.

## Syncs

| Date | Ember commit | Ember version | Merged into Spark | Conflicts |
|---|---|---|---|---|
| 2026-11-20 | `7a236185` | v0.5.0-beta.13 + 17 (PR #471) | `2c865299` | not recorded |
| 2026-11-22 | `6784948c` | v0.5.0-beta.14 + 9 (PR #496) | `c7b616b6` | 14 files, 22 hunks |
| 2026-11-22 | `b84acacb` | v0.5.0-beta.15 (the release of the commits above) | merge commit on `main` | none |
| 2026-11-28 | `f2277062` | v0.6.1 (reviewed from beta.15; nothing taken from 0.6.1 itself, which only redraws Ember's icon) | 22 cherry-picks, `266344f7`..`fcf32ad7` (OSphera/spark#22) | 5 commits: `2a4e56dd`, `c944476c` (agents' imports, docs), `94933b3e` (AI tests Spark deleted), `faa02f6d` (one doc paragraph), `96257b33` (message rows, Spark's tray tests) |
| 2026-11-29 | `1e298918` | v0.6.1 + Ember's desktop app since beta.15 (`apps/desktop`), and the server's half of its notifications, `0833b1b9` | 20 cherry-picks, `7f9847a4`..`ea21414d`, then Spark's `1f961879` (Memberful and SSO pass-through out) and `f5f25964` (named Spark) (OSphera/spark#24) | none. Not taken: Memberful codes `890698bd`, Ember's icons, and its signing, notarization, R2 downloads and self-update (`995e9896` on) |
| 2026-12-29 | `e6da3810` | v0.7.0 | 4 cherry-picks, `4ec1db9a`..`ecc5c798` | none. Not taken: signing, notarization, R2 downloads and self-update of Ember's Mac app (`995e9896` to `e705e37f`), Ember AI and connected apps (`009d3b1e`, `c09086a3`, `d35b14a3` and `ddf4988a` to `a9637b14`), and the release's version number |
| 2026-12-29 | `e104c975` | the 0.8 betas (one commit, taken by itself) | 1 cherry-pick, `0ecabed0`, then Spark's own commits on top: a personal agent's file addresses made from its key's digest, and sign-out clearing the browser's cache | 8 files: `bots/api.ts`, `files/addresses.ts`, `files/serving.ts`, `index.ts`, `store.ts`, `workspace.ts`, `direct-uploads.test.ts`, `docs/self-hosting.md`. Not taken, as Spark hasn't got what they're for: Ember's `runtime.ts`, versioned bot keys (`directBotToken`), direct uploads and their test, `readThreadsAcrossRooms`, and the outside-AI routes |
