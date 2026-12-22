# Self-hosting Ember

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/OSphera/spark)

Everything about running your own Ember: deploying it, the settings an administrator turns on, what it
costs, and where it keeps messages. The [README](../README.md) has the short version, and
[Development](development.md) covers working on the code.

The button copies this repository to your GitHub or GitLab account and deploys it to your Cloudflare
account, as [Deploying](#deploying) describes.

- [Deploying](#deploying)
  - [Updating](#updating)
  - [Betas](#betas)
  - [The build's token](#the-builds-token)
  - [A custom domain](#a-custom-domain)
  - [Who can join](#who-can-join)
  - [Single sign-on](#single-sign-on)
  - [Showing Spark inside another site](#showing-spark-inside-another-site)
  - [Sending email](#sending-email)
  - [Inviting people by email](#inviting-people-by-email)
  - [Push notifications](#push-notifications)
  - [Files](#files)
  - [People's agents](#peoples-agents)
  - [Huddles](#huddles)
  - [A preview from GitHub Actions](#a-preview-from-github-actions)
  - [A demo from GitHub Actions](#a-demo-from-github-actions)
  - [Resetting a password](#resetting-a-password)
  - [Security notes](#security-notes)
- [What it costs](#what-it-costs)
- [Storage: Durable Object SQLite or D1](#storage-durable-object-sqlite-or-d1)

## Deploying

The Deploy to Cloudflare button at the top asks you to name the repository, the Worker, the R2
bucket for files (turn R2 on for your account first) and a D1 database, to choose where messages
live, as [Storage](#storage-durable-object-sqlite-or-d1) says, and to make up a setup password,
`EMBER_SETUP_PASSWORD`, then Cloudflare's Workers Builds builds and deploys it, and again after
every push to the copy. Connecting GitHub or GitLab to Cloudflare the
first time leaves you on Cloudflare's page for deploying one of your own repositories, so click the
button again afterwards. If your account already has a bucket named `ember`, the form picks it, so
pick a new one there for this Ember's files, and choose Create new for the database if it picks one
another Ember uses. The copy has all of Ember but its `.github` folder, so
add the Update Spark workflow to it, as [Updating](#updating) says, for it to be offered Ember's
releases.

Cloudflare can build the copy before it has finished copying Ember into it. That first build then
stops at `pnpm run build` with `ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND`, `No package.json ... was found`,
because the commit it built holds only Cloudflare's `wrangler.jsonc`, and that commit isn't in the
copy's history afterwards. Push any commit to the copy, such as an edit to its README in GitHub's
editor, and Workers Builds builds and deploys the copy as it is.

To deploy from your machine instead, after `pnpm exec wrangler login`:

```sh
pnpm build
pnpm run deploy        # not `pnpm deploy`, which is pnpm's own command
```

Either way, `pnpm run deploy` (`apps/worker/scripts/deploy.ts`) makes the Worker's `SESSION_SECRET`
and a VAPID key pair for push notifications on its first deploy, and later deploys keep them, since
a new secret would sign everyone out and a new pair would end every push subscription. They go up
with the code and never appear in the deploy's output. So does the ID of the Cloudflare account the
Worker goes to, as `CLOUDFLARE_ACCOUNT_ID`, which a Worker can't find out by itself, for
[Set up huddles](#huddles) to fill in: the account the `CLOUDFLARE_ACCOUNT_ID` environment
variable names, if it's set, or else the only one your login reaches, as a Deploy to Cloudflare
build's token does. A login that reaches several gives none, unless you set the variable, and the
field starts blank. Where git's origin is a copy of Ember on GitHub, as a Deploy to Cloudflare build's
is, the deploy tells the Worker about it in three variables, for General's release card to link to
its Update Spark workflow ([Updating](#updating)): `GITHUB_REPOSITORY`, the copy's `owner/name`;
`GIT_BRANCH`, the branch that deploys, Workers Builds' or else `main`; and `UPDATE_WORKFLOW`, `true`
where the copy has the workflow. A `--var` of the same name keeps its own value.

Whoever deployed Ember sets it up, and nobody else. After Deploy to Cloudflare, open the Worker's
address and type the setup password you gave the form: `/first_run` asks for it before the
administrator's account, so nobody who merely finds the address can make themselves the
administrator, and it allows 10 tries at the password every 10 minutes, from anywhere, so guessing
it is slow. Once Ember is set up, setup closes for good, as in Campfire. If the password is
forgotten, give `EMBER_SETUP_PASSWORD` a new value in the Worker's **Settings**, under **Variables and
Secrets**, or from a terminal, and type that one:

```sh
pnpm exec wrangler secret put EMBER_SETUP_PASSWORD   # asks for it; add --name <worker> for a Worker not named in wrangler.jsonc
```

A first deploy from a terminal, for a Worker with no setup password, makes the Worker a setup token,
`EMBER_SETUP_TOKEN`, instead, and once it has deployed, prints the setup link that carries it,
`https://<your Worker>/first_run#token=<the token>`, which opens the form without asking for a
password. The token rides in the link's fragment, which no request or log sees, and the link is
spent once Ember is set up. If it's lost, give the Worker a setup password as above, or make a new
token, give it to the Worker, and open the link with that one:

```sh
openssl rand -hex 32                              # the new token: keep it
pnpm exec wrangler secret put EMBER_SETUP_TOKEN   # asks for it; add --name <worker> for a Worker not named in wrangler.jsonc
```

A deploy whose environment sets `EMBER_SETUP_PASSWORD` gives a Worker without one that password, and
makes it no token. A setup password of any length opens setup, as the deploy form can't ask for a
longer one; a setup token set to anything but 64 lowercase hex characters counts as a setup
password. Spaces and line breaks around either, which pasting can bring along, don't count. On
localhost, where `wrangler dev` serves, setup is open to whoever's there unless `.dev.vars` sets a
setup password or token.

The setup form suggests Kevin Rose and kevin@kevinrose.com for the administrator. To suggest your
own, set the Worker's `EMBER_SETUP_NAME_PLACEHOLDER` and `EMBER_SETUP_EMAIL_PLACEHOLDER` variables,
in `vars` in `wrangler.jsonc` for instance.

The administrator then signs in at `/session/new` with the email address and password they set up
with, and invites people with the join link on general's welcome card.

Ember insists on HTTPS, as Campfire does: plain HTTP is redirected to the same address over HTTPS,
and every answer from the Worker carries HSTS, except on `localhost` and loopback addresses, where
`wrangler dev` serves. Unlike Campfire's, it holds only the address it's given at to HTTPS, not the
names under it, which would be every name on a domain whose apex is Ember's custom domain. To serve
plain HTTP anywhere else, such as `wrangler dev --ip 0.0.0.0` for a phone on your network, set the
`DISABLE_SSL` variable to any value. `/up` answers 200 for uptime checks, as Rails' does, without
touching storage.

### Updating

Ember publishes [releases](https://github.com/OSphera/spark/releases), and a copy
made with Deploy to Cloudflare comes up to each with a pull request from its Update Spark workflow,
`.github/workflows/update-spark.yml`, once you add it. Cloudflare's copy leaves out Ember's `.github`
folder, so every deploy without the workflow ends its build log by saying so, and where git tells the
build which GitHub repository it's from, with a link that opens GitHub's editor on your copy with
Ember's workflow filled in: commit it there. Or create the file in your copy, on GitHub with **Add
file**, then **Create new file**, with what
[Ember's](https://github.com/OSphera/spark/blob/main/.github/workflows/update-spark.yml)
has.

The workflow looks for a newer release every Monday, or when you run it from the Actions tab (Update
Ember, then Run workflow), and opens a pull request, "Update Spark to v1.2.3", that links to what's
new. It brings releases alone, never a beta unless you ask for one, as [Betas](#betas) says. Merging
it deploys the update, as every push to `main` does, and that's all: each room's and the
workspace's tables bring themselves up to date the first time they open. A page left open goes on
running the Ember it loaded, so within a minute of the deploy while it's shown, or as it's shown
again, it says **Ember has been updated**, with **Reload** to load the update. Closing the pull request
instead turns that release down until the next, whose pull request brings its changes too. Workers
Builds builds each pull request's branch as a Preview, and the pull request shows whether it built;
that's all a Preview is for, since `wrangler.jsonc` gives Previews none of Ember's bindings and no
address.

Ember tells its administrators too: while a newer release is out, Admin on the rail has a dot, and
General, in Community settings, names the release, with its notes and how to update. For a copy the
deploy told the Worker about, **Open GitHub action to update** opens the copy's Update Spark workflow
on GitHub, where **Run workflow** opens the pull request now, or, while the copy has no workflow,
**Add GitHub action to update** opens GitHub's editor with it filled in, as the build log's link does.
To know, the Worker asks GitHub for the page of Ember's latest release once an administrator has Ember
open, telling it nothing but the version it is, and keeps the answer for six hours, but asks again
each time an administrator opens Admin, or presses **Check for updates** on General's Ember card, at
most once a minute. Under the button, the card says when GitHub last named the newest release.

A new GitHub repository doesn't let workflows open pull requests, so until yours does, the workflow
opens an issue instead, with a link that opens the pull request for you to merge. To have it open them
itself, tick **Allow GitHub Actions to create and approve pull requests** in your repository's
**Settings**, under **Actions**, **General**, **Workflow permissions**, and save.

Your copy shares no history with Ember's repository, so an update brings only what Ember changed
since the commit your copy was made from, or the release its last update brought, and keeps whatever
you changed, such as the names Deploy to Cloudflare gave your Worker and bucket in `wrangler.jsonc`.
Where one of Ember's changes meets one of yours, the pull request is a draft that names the files: edit
them on its branch to keep what both need, then merge it. Most have conflict markers around both
versions, yours after `<<<<<<< HEAD` and Ember's after `=======` up to `>>>>>>> ember/v1.2.3`; for a
file one side deleted, one that isn't text, or one in a folder Ember moved, it gives git's note on
what it did. GitHub doesn't let a workflow change workflows either, so an update leaves your copy's as
they are. Ember's others run only in its own repository, and when Update Spark's has a new version,
the pull request says so, for you to copy it over yours.

A release's migrations add to Ember's tables rather than take anything away, so reverting an update's
merge, which deploys the release before it, leaves tables that release still works with. The next
release's pull request brings the reverted one's changes again, with its own. To stop updates, disable
the workflow in the Actions tab.

`apps/worker/scripts/update-spark.ts` makes the update, wherever git 2.40 or newer runs. For a copy on
GitLab, which doesn't run GitHub's workflows, or to update by hand, run it in a clone of your copy, and
it leaves the update on a branch for you to push and merge:

```sh
node apps/worker/scripts/update-spark.ts    # makes update-spark/<the release>
git push -u origin update-spark/v1.2.3      # then merge it into main
```

A clone of Ember's own repository shares its history, so `git pull` brings it up to date too, or the
script, which merges from where yours and Ember's part.

### Betas

Before a release with big changes, Ember may publish betas of it, such as `v0.5.0-beta.1`, on its
[releases page](https://github.com/OSphera/spark/releases), marked as
pre-releases, for trying what's coming. Nobody gets one without asking: Update Spark brings a copy
releases alone, and a copy whose update script predates betas, as Ember 0.4.2's and earlier do,
doesn't see them at all. While a beta is out ahead of the newest release, General offers it to an
Ember on the newest release, in a reddish box of its own under the Ember card, since a beta is
experimental: **Ember 0.6 beta 1 is out to try**, with its notes and how to try it. Admin on the rail
has no dot for it. To know, the Worker asks GitHub for Ember's tags as `git ls-remote` does, with its
check for the latest release, telling it nothing but the version it is.

To try a beta:

- As a new Ember: the Deploy to Cloudflare button at the top of the beta's notes deploys it as
  [Deploying](#deploying) describes, with a Worker, bucket and database of its own, so it's a new
  community, apart from any you run.
- On your computer: in a clone of Ember, `git checkout v0.5.0-beta.1`, then `pnpm install`,
  `pnpm build`, which `pnpm dev` serves the app from, `pnpm dev`, and `pnpm seed` for a community
  to try it in, as [Development](development.md#getting-started) says.
- On a copy you have: run its beta workflow, **Update Spark to its newest beta**, from the Actions
  tab, and merge the pull request it opens. For a copy the deploy told the Worker about, General's
  **Open GitHub action to try it** opens the workflow on GitHub, where **Run workflow** runs it, or,
  while the copy hasn't the workflow, **Add GitHub action to try betas** opens GitHub's editor with
  Ember's filled in, `apps/worker/scripts/update-spark-beta.yml`, for you to commit. It runs the update
  script from Ember's newest release or beta rather than the copy's own, so it works however old the
  copy is. Update Spark's **Take Ember's newest beta** box, in the workflow Ember has had since 0.5
  beta 1, does the same with the copy's own script. Elsewhere, as on GitLab, run the beta's script in a
  clone of the copy, and push the branch it makes:

  ```sh
  git fetch https://github.com/OSphera/spark.git refs/tags/v0.5.0-beta.1
  mkdir ../ember-beta && git archive FETCH_HEAD apps/worker/scripts | tar -x -C ../ember-beta
  node ../ember-beta/apps/worker/scripts/update-spark.ts --beta   # makes update-spark/v0.5.0-beta.1
  git push -u origin update-spark/v0.5.0-beta.1                   # then merge it into main
  ```

  Run by hand, it brings Ember's workflows too, so in a copy Deploy to Cloudflare made, which has no
  `.github` folder, it names those the beta changed as conflicts: on the branch, keep
  `.github/workflows/update-spark.yml`, which brings the betas after it and the release, remove the
  rest, which run only in Ember's own repository, and commit before you push.

A copy that runs a beta is offered the betas after it, then the release, each as a pull request like
any update's, and from then on releases alone, until it asks for a beta again. A pull request for a
beta it asked for stays open until a release passes it. Its General says it's a beta, ahead of the
newest release, and the newest beta until a later one is out, which it says is available, then the
release, as Admin's dot does. General learned of betas in 0.5 beta 2, so 0.5 beta 1's says nothing of
the betas after it, though Update Spark and the beta workflow bring them. A beta's migrations count as
released ones, so a copy goes from beta to beta to release as it does from release to release, and
reverting a beta's update leaves tables the release before it still works with.

### The build's token

Workers Builds deploys a Deploy to Cloudflare copy with an API token it made for the copy's Worker,
`<your Worker> build token`. It holds far more than the seven permissions Cloudflare's docs list for
it: it may edit every Worker, R2 bucket, KV namespace, D1 database and queue in the account, its AI
and containers among much else, and the Workers Routes, certificates and Email Routing rules of every
zone in every account you belong to. That's why R2's **Manage API tokens** page lists it as Admin
Read & Write for all buckets. Ember's builds need four of those permissions: Workers Scripts, to
deploy the Worker, and Account Settings, User Details and Memberships, with which `pnpm run deploy`
finds the account's ID. On `d1` they need D1 as well, to make and migrate the database messages live
in ([Storage](#storage-durable-object-sqlite-or-d1)); on `do-sqlite` the deploy leaves the form's
database unbound and never touches D1. The Worker reaches its bucket through its binding, which takes
no token, the deploy form makes the bucket before the first build, and `wrangler.jsonc` binds no
namespace or queue and lists no routes. So once your copy has deployed, trim the token. In **My
Profile**, under **API Tokens**, choose **Edit** on it, remove every permission but Workers Scripts,
Account Settings, User Details and Memberships, and D1 on `d1`, and choose **Update token**. Edit
keeps the token's value, which the builds hold, where Roll would give it a new one and fail every
build until the Worker's **Settings**, under **Build**, name a token again.

Every build runs with that token, those of Update Spark's pull requests included, so the less it may
do, the less a dependency gone bad could. The Worker's **Settings**, under **Build**, name the token
it builds with, and deleting the Worker leaves the token as it was: delete it too, under **API
Tokens**, unless another Worker builds with it.

Trimmed, the token can still deploy Workers, and a Worker may be bound to any bucket, database or
namespace in its account, whatever its deployer's token may do with them. So keep what Ember's
deploys shouldn't reach, such as another project's files, in a Cloudflare account of its own.

### A custom domain

Ember answers at its workers.dev address until an administrator gives it one of your own, under
Domain settings in Workspace settings, at the workers.dev address, and at any other with Move to another
domain. They type the address, `chat.example.com` say, and choose Set up, which first checks whether
the address already reaches Ember, as one added to the Worker before does, and then offers just Save.
Otherwise it asks Cloudflare's resolver for the zone the address is in, `example.com`, and whose
nameservers serve it, and picks that provider in the DNS provider menu, or Cloudflare when it can't
tell. Ember holds no Cloudflare token to
add the address itself, since a token that can add a domain to the Worker can also deploy new code to
it, so the steps open the dashboard, copying what to paste there. With Cloudflare chosen:

1. If DNS found the domain at another provider, move its DNS to Cloudflare, which is free and copies
   its records, since a Worker's Custom Domain must be on a domain whose DNS Cloudflare runs, in the
   account that runs the Worker. Open Cloudflare copies `example.com` and opens the dashboard's
   Domains, where Onboard a domain takes it and names two nameservers, and the next step says where
   that provider takes them.
2. Once the domain is active on Cloudflare, add the address as a Custom Domain of Ember's Worker: Open
   Cloudflare copies `chat.example.com` and opens the Worker's Domains tab, from the workers.dev address
   Ember remembers being opened at, where Add Domain takes it. Cloudflare makes the DNS record and the
   certificate.
3. Use chat.example.com, which asks the address from the Worker for a one-time probe only this Ember
   answers, makes it Ember's address once it does, and opens Workspace settings there. Until then it
   says nothing answers there yet, or that something else does, so Ember is never sent to an address
   that doesn't reach it.

With any other provider chosen, the domain's DNS stays there, and the steps are those of
[When the domain's DNS is elsewhere](#when-the-domains-dns-is-elsewhere), ending with the same Use.

From then on, a page opened at any other address moves to the same page at the new one, and the bot
API's links name it. Everyone signs in once more there, since a session belongs to its address, and
turns notifications on again, which replaces their browser's subscription at the old address. Bots
and webhooks go on posting to the addresses they were given.

Moving to another domain takes the same steps, and Go back to the workers.dev address makes it
Ember's address once more, once the Worker finds Ember still answers there. Either way, every other
address sends people to Ember's, the domain it left included: that domain reaches Ember until it's
removed on the Worker's Domains tab, which only the dashboard does. So Custom domain names the domains
Ember moved away from, links to that tab, and checks each until it's gone. Workspace settings stay
wherever they're opened, so if Ember's domain ever stops reaching it, open Domain settings at the
workers.dev address and go back there. Deploys leave the domain alone as long as `wrangler.jsonc` lists no
`routes`, and keep the workers.dev address on (`workers_dev`), for going back.

#### When the domain's DNS is elsewhere

Cloudflare gives a Worker a Custom Domain only on a domain whose DNS it runs. To leave the DNS where
it is, Ember takes the address through Cloudflare for SaaS instead, as Set up's steps say once
another provider is chosen in the DNS provider menu. That takes another domain already on Cloudflare
in the account that runs Ember, `example.net` say, which the steps ask for, and a payment method,
though the first 100 addresses are free. In the Cloudflare dashboard, on example.net:

1. Under DNS, Records, add a proxied `AAAA` record, `ember-saas`, for `100::`, an address that goes
   nowhere.
2. Under SSL/TLS, Custom Hostnames, enable Cloudflare for SaaS, make `ember-saas.example.net` the
   Fallback Origin unless example.net has one already, and add `chat.example.com` with HTTP
   validation. Keep a Fallback Origin that's there: replacing it would send example.net's other custom
   hostnames to `100::`, and the route below takes chat.example.com to Ember whatever it is.
3. Under Workers Routes, route `chat.example.com/*` to Ember's Worker, and
   `chat.example.com/.well-known/*` to no Worker, so that Cloudflare itself answers the certificate
   authority when it issues and renews the address's certificate. A route for `*/*`, as Cloudflare's
   guide suggests, would send all of example.net to Ember.

Then, at example.com's DNS provider, add a `CNAME` record named `chat` for `ember-saas.example.net`,
which the steps say where each provider adds. That record is why the address must be a name under
the domain, such as chat.example.com: example.com itself can't be a CNAME. Once Custom Hostnames shows
the address and its certificate active, Use chat.example.com makes it Ember's address.

### Who can join

New people join with the join link until an administrator changes how under Who can join, in
Workspace settings' Membership, where each way has a switch:

- Open, off until it's turned on, lets anyone create an account at `https://<Ember's address>/join`,
  which the sign-in page links to as Create an account. Nobody checks that an email address is the
  owner's. Until Ember has Turnstile's keys, below, each network can sign up 5 people an hour, and
  once 50 people have joined in an hour, however they joined, signing up waits, so a flood can't use
  up the rows Workers Free writes in a day.
- Join link, on until it's turned off, lets in anyone with the link. Off, the link sends people to
  sign in, and on again, it's the same link.
- Email domain, off until it's turned on, lets in people with an email address at the domains an
  administrator lists, such as their company's. They ask for a link at
  `https://<Ember's address>/join/email`, which the sign-in page offers as "Have an address at
  example.com? Join with it", and Ember emails them one that joins with that address, once, within
  an hour, so turning it on before Ember can send email sets that up first, below. Ember emails an
  address at most 3 times an hour, whoever asks, links and the codes that [reset a forgotten
  password](#resetting-a-password) together, so nobody can fill someone's inbox with them, counting
  only the emails the provider takes, and until Ember has Turnstile's keys, each network can ask for
  10 links an hour. Each link is an email, so the provider's limits apply.
- [Single sign-on](#single-sign-on), below, off until it's turned on, which takes a provider set up
  first, lets in the people of an identity provider that speaks OpenID Connect. It can also be made
  [the only way in](#single-sign-on-only).

While Open is on, Join link and Email domain are set aside, keeping their settings. With all four
off, only the people administrators invite by email, below, can join.

Spark has no Memberful sign-in, which Ember has. A deployment that had it keeps its tables and
settings, which Spark ignores.

To have open sign-up, Email domain's page and the page for a forgotten password check that whoever
uses them is a person, an administrator sets up [Turnstile](https://developers.cloudflare.com/turnstile/),
which is free, by turning on the switch on Membership's Turnstile card, or with Set up Turnstile, under
the limits Open and Email domain say. It links to Turnstile in the Cloudflare dashboard, where they add a widget for
Ember's hostname in Managed mode, then takes the widget's site key and secret key and draws its check.
Once the check passes, Ember asks Cloudflare whether the secret key is the same widget's, and keeps
both, the secret key encrypted. Turning the card's switch off takes them away.

The sign-up page, Email domain's and the forgotten password page then show Turnstile's check, and the
Worker asks Turnstile about each form before it makes the account or emails the link or code, in place
of the limits on a network, which a room full of people on one network, or a launch, would soon reach.
Signing in has no check, so that one that doesn't load never locks anyone out; it has its own limit.

A deployment can give the Worker a widget's keys as secrets instead, which take the place of any given
in Membership, whose card then names them:

```sh
pnpm exec wrangler turnstile widget create Ember --domain chat.example.com --mode managed
pnpm exec wrangler secret put TURNSTILE_SITE_KEY     # add --name <worker> for a Worker not named in wrangler.jsonc
pnpm exec wrangler secret put TURNSTILE_SECRET_KEY
```

`pnpm run deploy` uploads the two when its environment has them, so the
Preview workflow passes repository secrets of the same names through.

### Single sign-on

People can join and sign in with an account at an identity provider that speaks
[OpenID Connect](https://openid.net/developers/how-connect-works/), the standard most providers
share, such as Zitadel, Keycloak, Authentik, Okta, Microsoft Entra ID or Google Workspace. Ember uses
the authorization code flow with PKCE, checks every ID token against the provider's published keys,
and needs nothing from any one provider, so the steps are much the same everywhere. It's off until an
administrator sets a provider up on the Single sign-on card in Workspace settings, and a Spark
without one behaves as if it had none: the sign-in page offers no Sign in with, and its addresses
answer that single sign-on isn't set up.

1. At the provider, register a web app for Ember that uses the authorization code flow with a client
   secret. Give it the redirect URI `https://<Ember's address>/auth/sso/callback`, and, if the
   provider offers back-channel logout, the logout URI
   `https://<Ember's address>/auth/sso/backchannel_logout`. The card shows both, with Ember's custom
   domain if it has one. Let it give refresh tokens, often called the refresh token grant or
   `offline_access`.
2. On the card, give the provider's issuer, the address its discovery document lives under (Ember
   reads `<issuer>/.well-known/openid-configuration` and checks it names the same issuer, exactly),
   and the app's Client ID and Client Secret, which Ember keeps encrypted. The name is what the
   sign-in page says: Sign in with Acme.
3. Turn on Single sign-on under Who can join.

A deployment can give the issuer and app as the secrets `SSO_ISSUER`, `SSO_CLIENT_ID` and
`SSO_CLIENT_SECRET` instead, which take the place of any the card set up. `pnpm run deploy` uploads
them when its environment has them, and the Preview workflow passes repository secrets of the same
names through.

Someone who signs in with the provider signs in as the person their account there is linked to, or
else joins as a new member, in every open room, named as the provider names them, passing over a
name with a word Blocked words keeps out, with a username made from it. Someone new comes to the
welcome page first, where both are theirs to change, and everyone here gets a DM welcoming them.
Accounts are linked by the issuer and the account's subject there, and by nothing else, so keep the
issuer once people have signed in: at another issuer, even the same provider's at a new domain,
everyone would be someone new. Spark never links an account by email address, nor connects one to
an account someone already has here: someone new whose email address someone here has already is
turned away and asked to sign in with their password, and people who joined another way keep
signing in as they did. Single sign-on is a way in beside the others, so to have only the provider's
people join, turn off the join link, Open and Email domain; administrators, and the people they
invite, keep their passwords, unless you make it [the only way in](#single-sign-on-only).

The card's Allowed groups keep Ember to the people in at least one of them, as the claim the card
names lists them: `groups` unless it says otherwise, as a list of names or an object keyed by them.
With none listed, anyone the provider signs in is let in. Administrators, and the people they invite,
need no group. A sign-in under way as the card's Client ID, groups or claim change is turned back, to
be tried again by the card as it is then. Extra scopes go in the card's Scopes, beside `openid`,
`profile`, `email` and `offline_access`, which Ember always asks for, the last while the provider
offers it.

The provider keeps having its say after sign-in. Each sign-in keeps the refresh token the provider
gave, encrypted, and once an hour the Workspace asks the provider again with it. When the provider no
longer takes it, as once someone is removed or deactivated there, or signs out there, or their token
expires unused, which it doesn't tell apart, the sessions that account signed in here end. When
someone is no longer in an allowed group, they're suspended, their sessions ending, until the next
hourly check, or a sign-in, finds them in one again. A refreshed ID token that leaves the groups
claim out puts its person in no group, but a refresh with no ID token goes by the userinfo endpoint,
and when that leaves the claim out, as Entra's does, it says nothing of groups, so a provider that
gives no ID token on refresh only enforces groups at the next sign-in, and one with neither a
refreshed ID token nor a userinfo endpoint keeps its accounts while it takes their refresh tokens,
without checking their groups. Ember needs the userinfo endpoint's answer only when there's no ID
token, or when Allowed groups lists some and the ID token leaves the groups claim out; otherwise,
while it's down, the ID token's word stands. An answer counts only whole: one whose ID token doesn't
check out, or whose userinfo endpoint answers for someone else, or doesn't answer when it's needed,
is no answer. A provider that doesn't answer is asked again every few minutes, for a day, after which
the sessions the account signed in end. The Workspace keeps one refresh token per account, the latest
sign-in's, so with a provider that rotates refresh tokens, an answer lost on its way back ends that
account's sessions here at the next check; signing in again starts them anew. A provider that gives
no refresh token leaves nothing to ask with, so after sign-in only a back-channel logout or the next
sign-in checks the account again. A back-channel logout ends the sessions that the provider's
session signed in here at once, or every session an account signed in, when it names the account, of
those signed in by the time the logout was issued, as the provider's clock has it, so that one
delivered late, or sent again, never ends a session signed in since. Either way, the sessions someone
opened with the sign-in link on their own profile end with the one that showed it, but not one opened
with a link an administrator made for them.

When the provider refuses someone's refresh token, or hasn't answered for it in a day, the keys of the
personal agents they made wait too: they read, post and follow huddles again once their person signs in
with the provider again. Once it's forgotten, or another takes its place, they wait until their person
signs in as Spark then lets them, as with an administrator's sign-in link: changing the provider alone
gives nobody it had refused their agents back. Someone who has a password in Spark has another way in,
so their agents' keys go on working, unless [single sign-on is the only way in](#single-sign-on-only).
A back-channel logout alone holds no key, as signing out at the provider sends one: the
next hourly check asks, and holds them if the provider refuses. With a provider that gives no refresh
token there's nothing to ask with, so nothing does. While someone is suspended for leaving the allowed
groups, their agents' keys don't work either.

The provider doesn't tell someone removed there from someone who signed out, so they stay a member here,
listed and in their rooms. When someone is removed at the provider for good, remove them in Spark too, in
the list of people under Membership, which turns their agents off for good.

Someone new is given the email address the provider gives only when the provider says it verified
it, since some providers let people set their own, and otherwise joins without one, which they can
add on their profile; their account there keeps it either way. While the provider signs someone
without a password in, as it does while it's set up, they aren't given one: the Worker refuses the one
they type on their profile, and says why, since a password would be another way in that holding their
session was enough to make, and that removing them at the provider wouldn't close. Once the provider
is forgotten, or its issuer changes, it no longer signs them in: an administrator's sign-in link lets
them in, and their profile offers a first password then. Single sign-on turns itself off while
there's no provider to sign in with, as once its secrets are gone or its saved secret no longer
opens under a new SESSION_SECRET.

Spark's desktop app doesn't yet pass a site's window through its provider, as Ember's did, so there
Sign in with opens in the browser; sign in with single sign-on in a browser.

Some providers need a word of care:

- Google's issuer, `https://accounts.google.com`, is every Google account's, so with an External
  consent screen anyone with one can join. To keep it to your company, set the groups claim to `hd`,
  the hosted domain Google names, and list your domain under Allowed groups.
- Microsoft Entra ID's issuer has to be your tenant's, `https://login.microsoftonline.com/<tenant
  ID>/v2.0`: the `common` and `organizations` addresses name a template rather than an issuer, which
  Ember refuses. Entra lists groups by their IDs, and leaves them out of a token for someone in more
  than about 200, who then isn't let in by group.
- Keycloak gives refresh tokens for `offline_access` only to people with the role of that name, which
  its default roles include; someone without it can't sign in, since Ember asks for it whenever the
  discovery document lists it.

#### Single sign-on only

On a Spark whose people all have accounts at the provider, such as one a community runs beside its own
membership, an administrator can make the provider the only way in, with Single sign-on only on the
card. While it's on:

- Nobody signs in with a password, administrators included, nor as a guest, nor with a sign-in link,
  and no password is reset. The sign-in page offers Sign in with the provider and nothing else.
- Nobody joins with the join link, Open, Email domain or an invitation, whatever their switches say,
  nor with an invitation sent before. Whether the provider's people join is still up to the Single
  sign-on switch and Allowed groups.
- Only sessions the provider started count. Every other one ends as it's turned on, a guest's and one
  that joining started included.
- [People's agents](#peoples-agents) go with their people. The agent of someone with no account at the
  provider, or whom the provider refuses, waits: its key works again once they sign in with the
  provider, or Single sign-on only is turned off. Signing out of Ember doesn't make it wait.
- Bots that administrators make are no one's, and keep their keys. A key signs nobody in.
- The provider can't be removed from the card, nor given another issuer. Its name, groups and client
  secret can still change.

It can be turned on only by an administrator who signed in with the provider themselves, so that
whoever turns it on is sure to get back in. On a new Spark:

1. Set up Spark, which makes the first administrator, with a password. Give that account an email
   address the provider doesn't give for anyone, since Spark turns away someone new whose address is
   taken.
2. Set up the provider on the card, and turn on Single sign-on.
3. Sign in with the provider in another browser, as whoever will look after this Spark, which makes
   them a member.
4. In the first browser, make that member an administrator, with the crown beside their name in
   Workspace settings' Membership.
5. In the second, turn on Single sign-on only. The first browser is signed out, and the account that
   set Spark up signs in no more.

Administrators need no Allowed group, so one who leaves theirs still gets in. One whose account at the
provider is removed doesn't, though, and if they were the only administrator who signs in with it,
nobody administers Spark. So make at least two people administrators.

Nobody can turn it off in Ember, so that nobody who borrows an administrator's browser can bring every
old password back. Whoever deploys it can, as when the provider is gone for good, a wrong client secret
keeps everyone out, or no administrator is left who can sign in:

```sh
echo off | pnpm exec wrangler secret put SSO_ONLY     # add --name <worker> for a Worker not named in wrangler.jsonc
```

Every way in then works as its switch says, and the account that set Spark up signs in with its password
and administers it again. If that password is lost too, [reset it](#resetting-a-password). Single
sign-on only stays off once the secret is deleted, until an administrator who has signed in with the
provider turns it on again, which they can't before the secret is deleted:

```sh
pnpm exec wrangler secret delete SSO_ONLY
```

`pnpm run deploy` uploads the secret when its environment has it, and the Preview workflow passes a
repository secret of the same name through. No other value does anything. Single sign-on only is also
off while there's no provider to sign in with, or the deployment's secrets give one with another
issuer, and on again once its own is back, such as when `SSO_ISSUER` is changed and later changed back,
unless an administrator has saved the card in between. To keep it off then, set `SSO_ONLY` to `off`
before changing the issuer back.

Spark's desktop app can't sign in with the provider yet, as above, so while this is on people use Spark
in a browser.

#### Zitadel

1. In a project, add an application of the type Web, with the authentication method Code (PKCE with
   a client secret, which Zitadel calls `CODE` with `client_secret_basic`). Add the redirect URI
   above, and, under the app's settings, the back-channel logout URI. Under Token Settings, check
   Refresh Token.
2. On the card, the issuer is your instance's address, such as `https://example.zitadel.cloud` or your
   own domain, and the Client ID and Client Secret are the ones Zitadel shows once, as it creates the
   app.
3. To let in only some people, give them a role on the project, check User roles inside ID Token
   under the app's Token Settings, set the card's groups claim to
   `urn:zitadel:iam:org:project:roles`, and list the roles under Allowed groups.

Zitadel's refresh tokens last 90 days by default however often they're used, after which the hourly
check finds the provider no longer takes one and the person signs in again; raise the refresh token
expiration in the instance's OIDC settings for longer.

### Showing Spark inside another site

A community with a site of its own can open its rooms in the middle of that site's pages. No site can until
an administrator names one, under **Show this chat inside another site** in Domain settings: one address,
such as `https://community.example.com`, with nothing after it. Spark then lets that site's pages, and no
other's, show home, the rooms and the sign-in page. Pages that change someone's account or the workspace
still open only by themselves. The site has to allow Spark's address in its own policy too (`frame-src`).

The two addresses should share a registered domain, as `chat.example.com` and `community.example.com` do:
then a browser sends Spark's session cookie into the frame. On unrelated domains it doesn't, and people are
asked to sign in there each time, which won't last. Signing in with single sign-on happens with Spark open by
itself, since providers refuse to be framed. Browsers don't ask to allow notifications from inside a frame
either, so people turn those on with Spark open by itself.

Inside a frame Spark leaves out its rail, as the site around it has a menu of its own. Emptying the address
takes effect as a page is next loaded.

### Sending email

Ember sends email with [Resend](https://resend.com), with an API key an administrator gives it, or
with [Cloudflare Email Service](https://developers.cloudflare.com/email-service/), which wrangler.jsonc
binds as `EMAIL`. Under Email, in Workspace settings' Membership, Set up email walks an administrator
through either, then the From address Ember's email comes from, under the community's name unless it
names another, and sends them a test email as it finishes, so that it checks itself. Turning
on Email domain, or Invite by email's Set up email, opens it too while Ember can't send email. Stop
sending email, beside it, takes the From address away, after which Ember emails nothing until email is
set up again.

With Resend, which sends 3,000 emails a month, at most 100 a day, for free, on Workers Free too:

1. Under Domains in Resend, add the domain to send from, and the DNS records it gives, until Resend
   says it's verified.
2. Under API Keys, create a key with Sending access, and paste it into Set up email. Ember asks Resend
   whether it takes the key, then keeps it in the workspace's settings encrypted with AES-GCM under a
   key derived from `SESSION_SECRET`, so a copy of the database alone doesn't give it away. A new
   `SESSION_SECRET` leaves it unreadable until an administrator pastes it again.

A Worker can have the key as a secret instead, which takes the place of one pasted in, leaving Set up
email only the From address to ask for:

```sh
pnpm exec wrangler secret put RESEND_API_KEY     # add --name <worker> for a Worker not named in wrangler.jsonc
```

`pnpm run deploy` uploads it when its environment has it, so the Preview workflow passes a
repository secret of the same name through.

With Cloudflare Email Service, in beta since April 2026:

1. Put the Cloudflare account that runs Ember on the Workers Paid plan, which includes 3,000 emails a
   month. On Workers Free it sends only to the account's own verified addresses.
2. In the Cloudflare dashboard, under Email Service, Email Sending, choose Onboard Domain and pick a
   domain on Cloudflare DNS, such as the one Ember's custom domain is on. Cloudflare adds the records
   sending takes.

Choosing Cloudflare Email Service in Set up email forgets a pasted Resend key. Once the From address
is typed, Set up email looks its domain up for the records Onboard Domain adds, the MX records on
`cf-bounce.<domain>` and the DKIM key at `cf-bounce._domainkey.<domain>`, and says whether it's
onboarded, with no Cloudflare API token, which Ember never holds. The records can't say whether the
account is on Workers Paid; the test email does. When the provider refuses it, Membership says why,
such as a domain that isn't onboarded or a day's quota used up. `wrangler dev` sends nothing with Cloudflare's binding: it logs each email and saves it to a
file.

### Inviting people by email

Under Invite by email, in Workspace settings' Membership, an administrator gives the email addresses
of the people to invite, and Ember emails each a link that joins with that address, once, within 7
days, whichever ways to join are on. Until Ember can send email, the card
makes the links for the administrator to copy and send. The invitations nobody has accepted are
listed there, each to send again, which replaces its link, or revoke, and joining with an invited
address, however someone joins, spends its invitation. A link keeps its secret in the address's
fragment, which never reaches a server, and Ember keeps only its digest. Each invitation is an email,
so the provider's limits apply, such as Resend's 100 a day for free.

### Push notifications

Push notifications need a VAPID key pair, which the first deploy makes. `pnpm vapid:keys` prints a
new one as the Worker's two settings, for `.dev.vars` or to replace a deployment's:

```sh
pnpm vapid:keys
pnpm exec wrangler secret put VAPID_PUBLIC_KEY
pnpm exec wrangler secret put VAPID_PRIVATE_KEY
```

Without them push is off, and `/api/health` tells an administrator why. Keep the pair once people
use it: browsers subscribe with its public key, so a new pair leaves everyone to turn notifications
on again. A pair from Campfire's `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` works as it is.

A new message is pushed from its room's Durable Object as the room tells the Workspace of it, to the
subscriptions of the members who aren't viewing the room and want to hear of it: each person keeps
one for each browser they turned notifications on in, which saves it again each time Ember opens
there, and only the 10 saved most recently. A message that notifies the room, as @channel does, and
@everyone in an open room, where everyone is, is pushed to everyone in it who hears its @mentions or
more, as a mention of each of them would be, and one with @here to those of them whose Ember is in use,
as Slack's are. Push services may contact
whoever `VAPID_SUBJECT` names, a `mailto:` or `https:` address, about your pushes; without it they see
this project's address. Each push is an outgoing request, of which the Workers Free plan allows 50 an
invocation, so the room sends 40 of the pushes for a message, or for a run of messages sent together,
itself, and hands the rest to the Workspace, 40 a call, each call an invocation with requests of its
own: a message that notifies a room of hundreds reaches every one of them.

An invitation into a huddle is pushed too, from the huddle's room, to the subscriptions of the
people it reaches who have Ember in view nowhere, as [Huddles](#huddles) describes. Its pushes go
the same way, 40 from the room and the rest through the Workspace.

Anyone can pause their notifications, as Slack's Pause notifications does, from the bell with a line
through it at the foot of the rail or on their profile: for 30 minutes, an hour, two hours, or until
9 the next morning in their browser's time zone. Until then nothing is pushed to any of their
browsers, an invitation into a huddle shows without its ring, and a half-moon on their picture tells
everyone else. What came meanwhile stays unread, and nothing is pushed of it once the pause ends.

### Files

The files people upload go to an R2 bucket, bound as `FILES` in `wrangler.jsonc` and
named `ember`. Turn R2 on for your Cloudflare account, then deploy: Wrangler binds the account's
bucket of that name, and creates it if there's none and its token may, or make it yourself first
with `pnpm exec wrangler r2 bucket create ember`. Change `bucket_name` to use
another. `wrangler dev` keeps files on your machine. Without the binding Ember keeps no files, and
`/api/health` tells an administrator so.

A file goes up in parts of 10 MiB, since a Worker takes at most 100 MB a request, and R2 puts them
back together. R2 deletes the parts of an upload nobody finishes after a week.

A picture's message shows its preview, a WebP, JPEG or PNG within 1200×800 that the uploader's browser
makes and sends before the last part, or the picture itself if every browser shows it and it's at most
5 MiB. Where neither would show it, as for a bot's picture, a HEIC from a browser that can't read one,
or a picture a browser couldn't make a preview of in 5 seconds, the Worker has
[Cloudflare Images](https://developers.cloudflare.com/images/optimization/binding/), bound as `IMAGES`,
make the preview. There's nothing to set up, and its free plan makes 5,000 a month. Past those, the
Worker's log says why it made none, and the message shows the picture as a file to download, as it
does a picture over 20 MB, 100 megapixels or 12,000 pixels a side. An account still on Cloudflare's
legacy Image Resizing subscription has to move to the Images one first. `wrangler dev` makes previews
on your machine.

### Downloading a room's messages

Someone in a room or a DM can download its messages with "Download messages" on the room's
settings page, which the three dots in its header open. The file is JSON Lines, one JSON object to a
line, and it's named for the room and the day, such as `ember-design-2026-11-15.jsonl`. It comes from
`GET /api/rooms/<room id>/export`, for the signed-in person's session.

The first line describes the room and the export: `type` is `room`, `format` is the file's format
number (1), and `exported_at`, `ember_version` and `room` (its `id`, `kind` and `name`, and for a DM, no
name and its `members`) say the rest. Each line after it is a message, oldest first, with `type`
`message`, `id`, `created_at`, `edited_at`, `author` (`id` and `name`, as written, and for a
[person's agent](#peoples-agents), `owner`, the `id` and `name` now of the person whose it is), `text` (plain
text) and `html` (the markup the room keeps), `in_reply_to` (the id of the message a reply is under,
for a reply in a thread, whether or not it was also sent to the room), `sent_via` (the name of the AI
app that sent it as its author, if one did, or `captions` for what its author said in a huddle),
`first_reading` (for that, its words as they first read, where `text` is a second reading that differs), `boosts` (each with its `id`,
`content`, `by` and `created_at`) and `attachment` (`name`, `content_type`, `byte_size` and `url`, for
a file message). Deleted messages aren't in it, nor is a message kept only for its thread's replies.
A file's `url` opens the file for whoever has it, as a file's links in the room do.

Only a member of the room can download it. An administrator who isn't in a room gets what anyone
outside it does, a 404, and a guest is refused. Each person can start 6 downloads an hour. An
export of everything in the workspace, for an administrator, isn't there yet.

### People's agents

Members can have agents of their own: each a bot with its own name, shown wherever its name is as
that person's, such as "Pete's agent", which posts and reads through the [bot API](bot-api.md) with
its key. It's for a member whose AI works for them, outside Ember, to take part under its own name
rather than theirs. It's off until an administrator turns it on: People's agents, at the bottom of the
Agents page in workspace settings, sets how many agents each person may have, from 0, as every
Ember starts, to 10. Lowering it turns nobody's agents off; it stops them making more.

- **Making one.** Your agents, on a person's profile, makes, renames, gives a new key to and deletes
  their agents, for anyone but a guest. Making one, and giving one a new key, take the person's current
  password, as changing their email address does, so holding their session isn't enough to make a key
  that speaks in their rooms. Its name is unique among everyone, in any capitals, as a chat bot's is,
  and nobody can take it while the agent is on.
- **Its picture** is the one chat bots start with until its person gives it one. In Your agents, the
  picture beside each agent changes it, and Remove picture brings the first one back. It takes what a
  profile picture takes, the same types, size limit and checks, and no password, as renaming doesn't.
  Only its person can change it: an administrator can't, as they can't rename or give a new key to
  someone's agent, though they can turn it off. The picture shows wherever the agent does, and the
  badge with whose agent it is still follows its name. An agent that's turned off, or deleted, keeps its
  picture on what it said.
- **Its key** is shown once, as it's made or given anew, and never again: Ember keeps only a digest of
  it, an HMAC under `SESSION_SECRET`, so changing that secret stops every person's agent's key, as it
  signs everyone out. A new key stops the old one at once. The key goes in `Authorization: Bearer`, as
  the bot API says, or in the address, as Campfire's takes it. Your agents says when each key was
  last used, to within 10 minutes.
- **Its rooms.** An agent is in no room until its person puts it in one, and only ever in rooms its
  person is in, never added to open rooms by itself, old or new. Its person, or an administrator, who
  has to be in the room too, puts it in or takes it out; nobody else can, nor list it among a closed
  room's members. When its person leaves a room, or is taken out of it, so is the agent. Only its person
  can start a DM with it. `GET /bot/rooms` tells it which rooms it's in.
- **Its person answers for it.** Removing or banning a person turns their agents off at once: whatever
  their keys began is turned away, they leave every room, and their keys never work again, even if the
  ban is lifted. Someone who deletes their own account turns theirs off the same way, and what the
  agents wrote stays, as it does when their person is banned. While a person is suspended, or the
  single sign-on provider that signs them in refuses them, until they sign in with it again, their
  agents' keys don't work either, nor do those of someone without an account there while [single sign-on
  is the only way in](#single-sign-on-only). An administrator sees everyone's agents, with whose each is and its rooms,
  under People's agents, and can turn any off. An agent turned off, or deleted, keeps its messages,
  still shown as its person's agent's; it can't be turned on again, but its person can make another.
- **Mentions and replies.** Anyone in a room with an agent can mention it, as anyone. A person's agent has no
  webhook: where a chat bot's webhook delivers is an administrator's choice, and a member choosing an
  address for Ember to call is a different question, so webhooks stay with administrators' chat bots. An
  agent reads what's new with `GET /bot/rooms/<room id>/messages?after=<message id>` instead.

An Agent badge follows a person's agent's name, with whose it is after it,
in the same places: its messages, a DM with it alone in the sidebar and the room's header, the mention
prompt, New direct message, and its profile. The bot API's messages and a room's download say whose it
is too ([bot API](bot-api.md), [Downloading a room's messages](#downloading-a-rooms-messages)).

### Huddles

A huddle is a room's call, by voice, by camera and by the screens people share, laid out as Slack's
is. The headphones at the top of a room start its huddle, or join the one going on, and show the rest
of the room how many are in it. So does the room's row in the sidebar, which ends with the faces of
the first two people in the huddle, the headphones and how many are in it, and says who they are
under a pointer. Starting or joining goes by a preview, which asks the browser for a microphone and
offers a choice of it and, where the browser has one, of the speaker; without a microphone you join
to listen. The preview's camera switch turns your camera on, which asks the browser for one only
then, shows you its picture and offers a choice of camera.

The huddle opens as you join it, over the page beside the sidebar, or over all of a phone's: a tile
for each person, with their camera's picture, or their avatar while it's off, their name, and a mark
while they're muted, as large as shows everyone in the window, and the microphone, the camera, the
screen and Leave along its base. Where the huddle is beside the sidebar, as on a computer, an arrow
beside the microphone opens a menu of the microphones to speak through and, where the browser can
choose one, the speakers to play the huddle through, and an arrow beside the camera a menu of the
cameras. The huddle changes to the one chosen without leaving, as muted as it was, and this
browser's next huddle starts with it. Someone who joined to listen can take up a microphone there,
and choosing a camera while yours is off turns it on. Minimizing it, or going to any page, leaves a
bar along the window's base, which follows you from page to page with the microphone, the camera,
the screen, the button that opens the huddle again, and Leave; a phone's bar has the microphone and
Leave, and opens the huddle at its name. Whoever is speaking has a green ring round their tile, and
round their face on the bar. Your browser tells who by how loud each voice it plays is, and your own
by your microphone, so nothing more is sent for it, and nobody muted shows as speaking. Up to 25
cameras can be on in a huddle at once, as sharp as the workspace's video quality, which an
administrator chooses, and is HD until one does. Chrome, Edge and the other browsers built on
Chromium send a camera in three sizes at once: 320 by 180 at up to 150 kbps, 640 by 360 at up to
500 kbps, and 1280 by 720 at up to 1.5 Mbps at HD, or 1920 by 1080 at up to 3 Mbps at Full HD, where
Standard sends the first two only. A camera that takes less, as an older webcam does, is sent in
fewer sizes. Each browser is sent the smallest of a camera's sizes that's as tall as its
tiles, counting the screen's own pixels, up to two for each of the page's, as a Retina screen has:
the small one with many people in the huddle, or beside a shared screen, and the large with few,
whose tiles grow as wide as 640px at HD and 800px at Full HD, where Standard's stop at 420px. Safari
and Firefox send a camera in one size, 640 by 360 at up to 500 kbps, which everyone is sent. Your
browser is sent the others' cameras only while you have the huddle open, and a camera's picture
isn't kept in step with its person's voice, which travels apart from it.

Every couple of seconds your browser measures its connections to the SFU. Once much of what you
receive or send is lost on the way, or round trips to the SFU take a second or more, the huddle says
"Your connection is unstable" beside how many are in it, or on its bar, and the others see a wifi
mark with a warning on your tile, until ten seconds go by without trouble. While what you receive
struggles, your browser asks for the others' cameras a size smaller, and smaller again every six
seconds, and ten seconds after it has steadied, a size larger, and so on back to the size your
tiles show, waiting longer each time a larger size brings trouble back soon after. What your browser
sends it adapts of itself. Much lost of one person's while the others' comes through is their
trouble, which their own browser finds, and it isn't taken for yours.

Share screen, beside the camera, has your browser ask which screen, window or tab to share, and
shares it until you stop it there or in your browser. Two people can share at once, as in Slack's
huddles, and a third is told so before their browser asks them anything. Everyone else sees a shared
screen large, all of it, in its own shape, under whose it is, with the huddle's tiles small beside
it, or under it, as on a phone held upright, whichever shows the screen larger. The tiles scroll by
themselves once there are more than fit there. A second screen shows among the tiles, first of them,
and a click on it shows it large in place of the other. Your own shows among your tiles, as the
others see it. A screen is sent as large as 2560 by 1440 at up to 3 Mbps, or 1920 by 1080 at up to
1.5 Mbps at Standard, at up to 15 frames a second, without its sound, and only to those who have the
huddle open: once it's minimized, its bar says who's sharing. A phone's browser has no screen to
share, so phones watch.

On a phone, where the huddle is over all of the page and has no arrows, a button beside the camera,
Switch camera, is there while your camera is on and the browser has another. It shows the camera
that faces the other way, as a phone's back camera does from its front one, or the next the browser
lists where it doesn't say which way its cameras face, and this browser's next huddle starts with
it. A phone opens one of its cameras at a time, so a huddle lets go of the camera that's on before
it opens another, on a computer too, and opens it again when the browser won't open the other, which
you're told. Your own picture shows as a mirror would, unless your camera faces away from you. A
phone's browser stops a page once its screen locks, and the huddle with it, so a huddle keeps the
screen of a phone or a tablet awake for as long as its page shows, where the browser can, which one
may refuse while the phone saves its battery. Whatever the browser stopped while you were in another
app, the others' voices, their pictures or the telling of who's speaking, starts again as you come
back to the page, and a tab that lost the room meanwhile joins the huddle again by itself.

Raise hand, after the screen's button where the huddle is beside the sidebar, and on its bar there,
shows a raised hand to everyone who has the huddle open: a sticker in the corner of your tile over
your name, by its emoji and what it's called, as Slack shows one. The arrow beside the button lists
the stickers there are, Slack's five: Raise hand, Be right back, Yes, No and Done. A sticker stays
on your tile until you take it off, or show another in its place, and goes with you as you leave.
While one shows, the button draws it, filled in, and takes it off, as Lower hand for a raised hand
and as Remove sticker for another. A click on the sticker itself, on your own tile, takes it off
too, and so does choosing it again. A tile under 176px wide has the sticker's emoji alone.

React, the face after it, opens the reactions and stickers over the huddle's buttons, a tab for
each. Reactions is the emoji picker: the emoji you pick is sent and the picker closes, as Slack's
does. On everyone's screen it rises from the base of the people in the huddle for four seconds, over
your name, as its emoji grows and it fades. While an emoji rises it has a pill in the corner of the
people, which says who sent the first of them, "You" or their avatar, and how many have come since,
and a click on it sends the same, as Slack's does. Several can rise at once, each from the next of
five places, which are right of the people's middle, as Slack's are. Where the people have under
672px, as beside the huddle's thread, the places are across more of them, and on a phone they stop
short of the pills. Stickers lists the same five, which is where a phone has them, and closes as you
choose one. On a phone narrower than 360px, React is in the menu of More, and on a screen too short
for the two tabs over the emoji, as a phone's held on its side, they're beside them. A reaction
holds still for someone who has asked their device for less motion, and a screen reader says each
sticker and each reaction as it shows: "Sam Rivera: Hand raised", "Sam Rivera reacted with 🎉".
Neither makes a sound or is kept anywhere, the huddle's bar shows no more of them than your own
sticker on its button, and the room passes on twenty reactions from one tab in ten seconds at most.

Captions, the CC button after React, has your own computer write down what you say, for everyone in
the huddle to read, and for the huddle's thread to keep. Each person turns on their own: a speech
model runs in your browser, on your microphone alone, and only the words it makes leave your
computer, by the huddle's own connection to the room. So nobody's voice goes anywhere it didn't go
already, and nothing is sent to a transcription service. Your tile shows CC beside your name for as
long as you're captioned, on everyone's screen. What you say shows under the people in the huddle,
by your name, for six seconds, three lines at most: while you speak, the words so far, which change
as the model hears more of the phrase, and once you pause, the whole phrase. On a computer with
enough to spare, a larger model then reads the whole phrase once more, and what it makes of it takes
the place of the first a moment later, here and in the thread. The captions are
English only, and they're small models', so they get words wrong, more often with several people
talking or with unusual names.

The huddle's thread is its transcript. The room writes what each captioned person says there, as
replies in their name marked "via captions": a turn to a reply, which is what they said until they
paused for five seconds, someone else spoke, or it came to 600 characters. A phrase the larger model
is reading again is waited for, eight seconds at most. Only whole phrases are
written, as they last read, never the words that changed while a phrase was said. So turning captions on means what
you say is kept, in the room, for everyone in it to read, during the huddle and after, as the
button says when you point at it. A turn is yours as any message is: you can edit it or delete it,
search finds it, and a download of the room has it. Where the larger model made something else of
it, the first reading is kept beside it, which nobody sees in the app: it's for the agents in the
room, who can work out more from the two, and a download has it. It goes when you edit the turn or
delete it. It notifies nobody. Whoever isn't captioned
isn't in the transcript, so someone who is can ask the rest: Ask everyone to turn on captions shows
under the people once your own are on while someone else's aren't, and each of the others is then
offered Caption what I say, to take up or not. A browser remembers that you had captions on, and
your next huddle there starts with them, until you turn them off.

An agent in the room reads the transcript as it reads any thread, with the bot API's
`GET /bot/rooms/<room id>/messages?thread=<the huddle's message id>`, where a turn has
`"sent_via": "captions"`. One that follows a huddle as it happens asks
`GET /bot/rooms/<room id>/huddle`, which says who's in the huddle and what's being captioned, word by
word ([the bot API](bot-api.md#following-a-huddle) has the details).

The first time you turn captions on, your browser downloads the model from Ember itself, about 35
MB, which the huddle counts off, and keeps it as it keeps any file, so they start sooner after
that. Captioning took about half of one processor core while someone spoke, on the fast laptop it
was measured on. The larger model, another 63 MB, comes only once your captions have shown that your
computer keeps up with plenty to spare, while they go on, and goes again, without a word, should it
not keep up after all. A phone does without it. A
computer that can't keep up with reading a phrase while it's said shows each phrase after its pause
instead, and one that can't keep up with that turns your captions off and tells you so. There's no
other way to be captioned yet: a server that would caption whoever's computer can't is planned, and
not built, since it would send their voice out of the huddle, which is a different promise from this
one. A phone has captions in More's menu. The button is there only in a browser that can run the
model: one with WebAssembly, workers and an audio worklet.

To see how captions do on a computer, open the browser's console (Command-Option-I on a Mac,
Control-Shift-I on Windows and Linux, in Spark Desktop too) and look for lines that start with
`[captions]`: which models loaded, how long each phrase took to read, what became of its second
reading, and why captions slowed or stopped. They say nothing of what was said, so they can be pasted
in a bug report. The first of them say what to type to have your own words in them as well. They stay
in your browser.

The models are Moonshine's tiny and base ones (Useful Sensors, MIT license), run by transformers.js (Apache
2.0) on ONNX Runtime Web (MIT). They aren't in Ember's repository: `pnpm build` fetches them the first
time, about 125 MB, from Hugging Face and jsDelivr, at pinned versions, checks each file against its
SHA-256 (`apps/web/caption-files.ts`), and puts them under `/captions/` in the built app, so your
Ember serves them and browsers ask nobody else. A build that can't fetch them says so and leaves
captions out, and so does one with `SPARK_CAPTIONS=off` in its environment. If you keep a wrangler
config of your own, add `"!/captions/*"` to its `run_worker_first`, as `wrangler.jsonc` has it, so
the files are served without the Worker; without it they're still served, through it. The room
passes on sixty captions from one tab in ten seconds at most, and holds the latest 200 in memory
while the huddle goes on, for the agents that follow it.

A sound plays as someone joins the huddle, yourself included, and another as someone leaves it. While
you're the only one in it, quiet music plays on a loop, as Slack's does, from five seconds after you
find yourself alone until someone joins you. The two sounds, and an invitation's ring, were written
for Ember and the music was generated for it by Google's AI, so nothing is owed for playing them, and
`apps/web/src/lib/huddle-sounds/` says where each came from and how to change them.

Each person chooses which of these they hear, under **Huddle sounds** on their profile, where
huddles are on: a switch for the music, "Play music when you're the only one in a huddle", one for
the two sounds, "Play a sound when someone joins or leaves", and one for an invitation's ring, "Ring
when someone invites you to a huddle". Each is on until they turn it off, and is saved as it's
moved, with their account, as Slack keeps its preferences, so it holds wherever they're signed in,
and their other tabs and devices go by it at once. So does the huddle they're in: the music stops
as it's turned off, and turned on while they're alone, starts five seconds later. With the ring off
an invitation still shows, without a sound, and still reaches them as a push notification where it
would have. While they've paused their notifications it shows without a sound too, and isn't pushed,
as [Push notifications](#push-notifications) says.

Ctrl+Alt+Shift+H (⌘⌥⇧H on a Mac) leaves the huddle you're in, or opens the preview for the room
you're looking at, and Ctrl+Shift+Space (⌘⇧Space) mutes and unmutes. The arrow beside the headphones
copies the huddle's link, which opens the room at the preview, or the huddle once you're in it. A
huddle takes up to 50 people and ends when the last of them leaves. A tab is in one huddle at a time,
and joining a room's huddle from another tab or device leaves it in the first.

A huddle has a message in its room, as Slack's does, which Ember writes as the huddle starts, in the
name of whoever started it. Where a message has its author's face and name, it has the headphones
on green and "A huddle is happening", with LIVE beside it, and under that the faces and names of
whoever is in the huddle, and Join, which opens the preview, in any tab that isn't in it. Once the
last of them has left it reads "A huddle happened", and says who was in it and for how long: "Sam
and Priya were in the huddle for 24 minutes". It's a message in what else it has: its time and its
link, reactions, and a thread, where what a huddle settled can be written down, and search finds it
by "A huddle started", which it has for its text. But it marks nothing unread, notifies nobody and
is sent to no webhook, since the sidebar already shows a huddle and an invitation rings whoever is
wanted in it, and nobody can edit it. Whoever started the huddle can delete it, as can an
administrator, which leaves the huddle going with no message. Someone who was in a huddle and joins
the room's again within half a minute of its end goes on with that huddle, under the same message,
so the last person's lost connection doesn't leave the room two of them. Anyone else starts another.

A huddle that nobody joined leaves no message, as Slack's leaves none: once whoever started it has
left, its message goes from the room, as a deleted message does. It stays where it's someone's to
come back to: for whoever was invited into the huddle, as the others in a direct message are, so
that a huddle nobody answered still shows there, and for a reply in its thread or a reaction.
Whoever comes back to a huddle that left no message starts another.

The huddle shows that thread itself, beside the people in it, where Slack's huddle window has it:
under Thread, it says what a huddle's thread is for, then what's been written in it, over a composer
to reply in, with files and links as in any thread. What you send there, everyone in the huddle
reads as it comes, and it stays in the room, under the huddle's message, once the huddle is over.
A reply begun in the thread beside the room is there in the huddle to go on with, and the room's has
it as the huddle's left it. Close thread takes it away, as does Thread, among the huddle's buttons
after React, which shows it again with the cursor in its composer: closed, it leaves its
space to the people in the huddle, or to a screen someone shares. The thread is there as a huddle
opens, in a window at least 1180px wide. A narrower one, or a phone, has the thread in the room,
from the huddle's message. It comes to the huddle over a connection of its own to the huddle's room,
whatever page the huddle is open over, and having it there is neither being in the room, which
doesn't show you among who's here for it, nor reading it: what's said in the room meanwhile still
marks the room unread, unless it's a reply sent there from the thread too, which you've seen. A
huddle whose message has been deleted has no thread, and says so.

A direct message has a huddle too, with the headphones at its top and its mark on its row in the
sidebar, when there's someone in it to huddle with, which a bot isn't, nor anyone who
can no longer sign in. Starting one there invites the others in it. Wherever they have Ember open,
an invitation shows in the window's corner, under the header, whatever page they're on: who invites
them, over Decline and Join. It rings for half a minute, in one of a browser's tabs at a time, and
without a sound for someone who's in a huddle already, or who has turned the ring off on their
profile. Join opens the huddle's preview, so nobody is in a huddle before they've said how they join
it, and answering an invitation, either way, takes it down in their other tabs and on their other
devices. Whoever started the huddle isn't told of a Decline. It stops ringing by itself once the
huddle is over, or once they're in it. An invitation reaches the people in the direct message who
hear its @mentions or more, so nobody who has turned its notifications off. Nothing is kept of an
invitation, so a tab whose connection is down when one comes never shows it.

Anyone in a huddle can invite more of its room's people into it. Invite people, the first button
along the huddle's base, or in the menu of More, the last before Leave, on a phone, lists the people
in the room who aren't in the huddle and could join it, by name, 20 at a time under a search once
there are more. Tick one or more, up to 50, and Send Invite has the room invite them as it does for
a direct message's huddle, and an invitation into a shared room says which: "Priya Patel invites you
to a huddle in Launch". Here too, it rings only those who hear the room's @mentions or more, and
whoever sent it is told who they invited, not who it reached, nor of a Decline.

Whoever an invitation reaches who has Ember in view nowhere is sent it as a push notification too,
on each browser and phone where they turned notifications on: someone with no tab of Ember open,
with every one in the background, or with none heard from in the last minute, as on a laptop gone
to sleep. A tab says whether it's shown as it connects, and each time it's hidden or shown again.
The notification is titled with who invites them and reads "Invites you to a huddle", and in which
room for a shared room's, and opening it opens the room, where the huddle is to join. A push
service keeps it for a minute for a device it can't reach, where it keeps a message's for four
weeks, so a phone that was off isn't told of a huddle long over. Once shown, it stays until it's
opened or dismissed: answering the invitation somewhere else, or the huddle ending, doesn't take it
down. A tab in the background still shows the invitation, and rings if its browser lets it, so
someone with Ember behind another tab may get both. So may someone looking at a tab left open
since before Ember was updated to do this: such a tab doesn't say whether it's shown, so it
doesn't count until it's reloaded.

While huddles are on, the sidebar has a Huddles row over the rooms, as Slack's has, which opens the
Huddles page. Happening now lists the huddles going on in your rooms and direct messages, the
latest to start first: each with its room, LIVE, who's in it and when it started, their faces, and
Join, which opens the preview, unless this tab is in that huddle. The rest of its card goes to the
room. The row ends with how many of them there are, on green. Under them, Recent huddles lists the
latest 50 that are over, as Slack's page does: each with its room, when it started, how long it
went on, how many replies its thread has, and the faces of the first who were in it, whom a pointer
names. A row goes to the huddle's thread, beside its room. Everyone in a room has its huddles
there, whether they were in them or not, and the huddles from before Ember had the page are listed
once someone next opens their room. A huddle nobody else joined is listed only while its thread has
a reply, as Slack lists none that left nothing behind. One whose message is deleted goes from the
list, as a deleted room's do, and the rooms you've hidden from your sidebar are left out of both
lists and of the row's count. The page keeps up by itself: a huddle shows as it starts, moves to
the recent ones as it ends, and counts its thread's replies as they're written. With huddles
turned off the row goes from the sidebar, and the page, at `/huddles`, still lists the recent ones.

An administrator turns huddles on under Huddles in community settings, with the switch on its card.
Huddles run through Cloudflare's [Realtime SFU](https://developers.cloudflare.com/realtime/sfu/),
which carries what each person in a huddle says and shows to the others, by an SFU app in your Cloudflare
account. Turning the card on opens Set up huddles, which has two steps: create the app under
Realtime, Serverless SFU in the Cloudflare dashboard, which the dialog's button opens, in the
account Ember is deployed to when the deploy gave it, then copy the app's App ID and App Secret into
the dialog, where the secret shows as dots. Before it keeps the keys, the Worker asks the SFU to
start a session with them (`POST /apps/{appId}/sessions/new`), which nobody connects to, so an app
Cloudflare doesn't know, or a secret that isn't the app's, is refused on its field. Cloudflare can
take a minute to know a new app everywhere. Change keys takes another app's, and turning the card
off forgets them, which ends any huddle going on within half a minute. Setting Ember up asks about
huddles too: once it has made the administrator's account, Set up Ember asks whether to turn them
on, and takes the same two steps before it opens Ember, or Not now, which leaves them to community
settings. The secret stays in the Worker, which alone asks the SFU's API: a browser sends its
microphone, its camera and the screen it shares to the SFU, and hears and sees the others from it,
over WebRTC, and finds its way there with Cloudflare's STUN server (`stun.cloudflare.com:3478`).
What the SFU charges is in [What it costs](#what-it-costs).

While huddles are on, the tab has a second card under the first, with a switch for each thing people
may do in a huddle, Cameras and Screen sharing, each on until an administrator turns it off. With
Cameras off, the preview has no camera switch and the huddle no camera button, a camera that's on
goes off, which its person is told, and the room refuses any camera it's asked to show. With Screen
sharing off, the huddle has no button to share a screen, a screen that's shared stops being, which
its person is told, and the room refuses any it's asked to show. With both off, huddles are voices
only. The room takes down whichever cameras and screens a tab left on, eight every half minute.
Turning a switch on again gives its buttons back, and nobody's camera comes on, or screen is shared,
by itself.

Under that card is Video quality, Standard, HD or Full HD, which is HD until an administrator
chooses another, and is saved as soon as it's chosen. Standard sends cameras at 640 by 360 and
screens at up to 1920 by 1080, HD cameras at up to 1280 by 720 and screens at up to 2560 by 1440,
and Full HD cameras at up to 1920 by 1080, with screens as at HD. A change applies to the cameras
turned on and the screens shared after it, and those on already stay as they are. Full HD asks the
most of a computer, whose browser encodes its camera three times over, and Chrome makes a camera's
picture smaller while its computer is too busy to keep up, so it suits teams with fast computers and
connections. What each costs is in [What it costs](#what-it-costs).

A room can go without huddles, as a Slack channel can. While huddles are on, a room's settings have
a Huddles switch for administrators, as only a Slack workspace's owners and admins change a
channel's, which is on until one turns it off and saves. The person who made the room can change the
rest of its settings, and has no switch unless they're an administrator. A room with it off has no
headphones at its top, its huddle's link opens the room and says that huddles are turned off there,
and the room lets nobody into a huddle. A huddle going on there ends, which the settings say before
they're saved: each tab in it leaves as it hears of the change, and tells its person why, and the
room ends it within half a minute for any that didn't. Everyone else in the room reads in its
settings that it has no huddles. An administrator has a room's settings only while they're in the
room, so a private room's huddles are for an administrator in it to turn off. A direct message has
no settings, and its huddles go by who's in it. Turning huddles off for everyone leaves each room's
switch as it was, for when they're on again.

Some networks, like an office's or a hotel's, block the way a browser reaches the SFU, and nobody on
one can connect to a huddle. A third card, Relay for strict networks, gives huddles a relay for them:
Cloudflare's [TURN service](https://developers.cloudflare.com/realtime/turn/), by a TURN key in your
Cloudflare account. Turning the card on opens Set up the relay, which has two steps: create a TURN
key under Realtime in the Cloudflare dashboard, which the dialog's button opens, then copy the key's
TURN Token ID and API Token into the dialog, where the token shows as dots. Before it keeps the key,
the Worker has Cloudflare make a relay's servers with it, which nobody is given, so a key Cloudflare
doesn't know, or a token that isn't the key's, is refused on its field. Change key takes another's,
and turning the card off forgets it, as turning huddles off does, while another SFU app's keys leave
it as it is. The token is kept encrypted and stays in the Worker. As each tab joins a huddle, the
Worker asks Cloudflare for the servers its connections go by, the relay's among them, with a name and
a credential made for that tab, which last a day. A browser still reaches the SFU directly where it
can, and through the relay only where its network blocks the way. Cloudflare has four seconds to
answer, and a tab it doesn't answer for joins without the relay, which the Worker's log says. A tab
whose connection fails once its day is over joins again, for new ones. Cloudflare doesn't charge for
the TURN service when it's used with the Realtime SFU.

### A preview from GitHub Actions

The Preview workflow (`.github/workflows/preview.yml`) deploys `main` to a Worker named
`ember-production` on your workers.dev subdomain when run by hand from the Actions tab. It needs two
repository secrets, and skips without them:

- `CLOUDFLARE_API_TOKEN`: a token made from the "Edit Cloudflare Workers" template.
- `CLOUDFLARE_ACCOUNT_ID`: under Account details on the Workers & Pages overview.

The first deploy makes the Worker's `SESSION_SECRET` and VAPID key pair, and later ones keep them;
they go up with the deploy, never in its logs, as the account's ID does, for Set up huddles to fill
in. A public repository's Actions logs are public too, so
the workflow prints no setup link and makes no setup token: the Worker takes its token from an
`EMBER_SETUP_TOKEN` repository secret, if you add one (`openssl rand -hex 32`) before the first
deploy, and the run's log then says to open `<the preview>/first_run#token=<your token>` to set
Ember up. Without the secret, the deploy check says nobody can set the preview up until you give it
a setup password with `wrangler secret put EMBER_SETUP_PASSWORD --name ember-production`, which asks
for it, or deploy it from a terminal with `pnpm run deploy --name ember-production`, which makes a
token and prints the link.

Repository variables named `EMBER_SETUP_NAME_PLACEHOLDER` and `EMBER_SETUP_EMAIL_PLACEHOLDER`, if
you add them, become the preview's setup form placeholders.

The preview is a private workspace, which its administrator invites people to with the join link.
Its version, under the sign-in page's card, is the commit it deployed. After each deploy,
`node apps/worker/scripts/check-deploy.ts <url>` checks, without signing in, that `/api/health`
answers (which needs `SESSION_SECRET`, and the Workspace and a room's Durable Object reading their
storage), that the page loads through the Worker with its headers, that the API asks for sign-in,
and whether Ember is set up yet, or waits for its setup password or link. `/api/health` tells
strangers only whether Ember is up; with the Worker's `EMBER_RECOVERY_TOKEN` in its environment, the
check hears which storage it uses too, and why when it's down. It sends the token only to an `https://` address,
or an `http://` one on this machine, and follows no redirect with it. The preview's link is on the
run's summary and under the repository's Deployments.

### A demo from GitHub Actions

The Demo workflow (`.github/workflows/demo.yml`), run by hand from the Actions tab, deploys `main` to
a Worker of its own, `ember-demo`, with its own R2 bucket, and has `pnpm seed`'s made-up team set it
up and talk, for people to try Ember without touching the preview. It takes the same two repository
secrets, and the bucket has to exist first: `pnpm exec wrangler r2 bucket create ember-demo`. Its
first run takes a setup token (`openssl rand -hex 32`) and everyone's password, which the run masks
in its log. Sign in as Maya Chen, its administrator, to find its join link in Membership, and pass that
on to whoever's trying it. A run without them brings the demo up to `main`'s code.

### Resetting a password

While Ember can send email, above, someone who forgot their password resets it themselves: the
sign-in page's "Forgot your password? Reset it" opens `https://<Ember's address>/passwords/new`,
where they give their email address, and Ember emails them an 8-digit code. The code works for 15
minutes, 5 tries and only until a newer one is sent, and with it they choose a new password, which
signs them in and ends their other sessions. The page says the same whether or not the address has an
account. Ember emails an address at most 3 times an hour, counting Email domain's links, and until
Ember has Turnstile's keys, each network can ask for 10 codes an hour. Each try of a code counts
against sign-in's limit, 10 tries from a network in 3 minutes. A network is an IPv4 address, or an
IPv6 address's /64, since whoever has one address in a /64 has them all.

Otherwise, someone who can't sign in gets a new password from `apps/worker/scripts/reset-password.ts`.
The Worker takes recovery requests only while its `EMBER_RECOVERY_TOKEN` secret is set, and the
script sends the same token from your shell's environment, so set one up just for the reset (add
`--name ember-production` to each `wrangler` command for the preview):

```sh
export EMBER_RECOVERY_TOKEN=$(openssl rand -hex 32)
printf %s "$EMBER_RECOVERY_TOKEN" | pnpm exec wrangler secret put EMBER_RECOVERY_TOKEN
node apps/worker/scripts/reset-password.ts https://<your Worker> ada@example.com
pnpm exec wrangler secret delete EMBER_RECOVERY_TOKEN
```

The script asks for the new password twice without showing it, or reads one line from stdin. All
the person's sessions end, with the sign-in links they showed, and their open tabs go to sign in.
Their browsers get no pushes until they sign in again. Their role and status stay as they
were, so someone deactivated or banned still can't sign in. Whoever has the token can take over any
account, so delete the secret once you're done; without it, the endpoint answers 404, as any
address the API doesn't have does.

### Security notes

What a self-hoster should know, beyond keeping the setup password and link to themselves:

- The API token Deploy to Cloudflare's builds run with may edit nearly everything in your account,
  every R2 bucket included, so trim it, as [The build's token](#the-builds-token) says.
- Every answer carries a `Content-Security-Policy` beside Rails' headers: scripts only from your
  Worker and from Cloudflare Web Analytics' beacon, images from any HTTPS site, since link previews
  show their page's image, and no page of Ember's in a frame elsewhere. The worker that captions a
  huddle has a policy of its own, since a worker goes by its own script's and not its page's
  (`apps/web/public/_headers`): scripts and requests from your Ember alone, and WebAssembly
  (`'wasm-unsafe-eval'`), which the speech model runs as. No page's policy allows that. Cloudflare adds the beacon to
  Ember's pages when Ember has a custom domain in a zone with
  [Web Analytics](https://developers.cloudflare.com/web-analytics/) on, and it measures how fast pages
  load and respond for the people who open them. When the policy gets in the way of something in a browser, the
  browser reports it to `/csp-report` and the Worker logs it, so look there if a page misbehaves.
- Link previews and bot cards show images from other sites, which load without a referrer: a site
  sees the reader's IP address, but not which Ember shows its image.
- Unless [single sign-on is the only way in](#single-sign-on-only), an administrator can make a
  sign-in link for anyone, administrators included, which signs in as
  that person for 4 hours, more than once, while the session that showed it is still signed in as an
  administrator. Your own link works only while the session that showed it does, so signing out, a
  password reset, or a new password saved in another session ends it. A new password saved in the
  session that showed it ends every link that session had shown until
  then, those an administrator showed of other people included, and the ones it shows from then on
  work. Its id travels in the address's fragment, which no log sees.
- A file's address is signed and never expires: whoever has it can open the file until its message
  is deleted, as with Active Storage's links. A bot is given the addresses of the files in its rooms,
  with the messages its webhook is sent and those the bot API answers, so it can read them.
- A bot's webhook payload carries a key of the webhook's own, never the bot's. It posts and reads as
  the bot in the message's room alone, and stops working once the webhook's URL changes or it's
  removed, or the bot's key is reset, so a server Ember no longer delivers to can't go on posting as
  the bot. Point bots only at servers you trust all the same. Webhooks go only to https, or to http
  on localhost, so nobody on the way reads the key; a bot saved with an http URL elsewhere before
  gets no deliveries until its URL is changed, and the Worker's log says why.
- A [person's agent](#peoples-agents) speaks in its rooms with its key alone, so whoever holds the key
  holds the agent. Ember keeps only its digest, shows it once, and stops it at once when its person is
  removed or banned or deletes their account, gives it a new key or deletes it, or an administrator turns it off. Making one or
  giving one a new key takes the person's password. It goes only into rooms its person is in, by their
  hand or an administrator's, so it reads nothing its person can't, and it's a bot, never an
  administrator, whatever its person is. Changing `SESSION_SECRET` stops every person's agent's key.
- Anyone in a room can click a [button that acts](slack-webhooks.md#buttons-that-act) on a bot's
  card there, and the bot is told who clicked, so a bot that should act only for some people has to
  check that itself. The room sends the button as the bot posted it, never what a browser says of it.
- Workers Logs record each request's address, which for Campfire's bot API, when the key is in the
  address, and for the Slack-compatible webhooks holds the bot's key, and for the join link its code.
  A bot that sends its key as `Authorization: Bearer <bot key>` to `/bot/rooms/<room id>/messages`, as the
  Agents page's commands do, leaves none in a log ([the bot API](bot-api.md)); only the
  Slack-compatible webhook has to keep its key in its address. Reset key and Regenerate join link are
  the remedies if a log is shared, and
  `"logs": { "invocation_logs": false }` under `observability` in `wrangler.jsonc` drops the
  per-request record.
- A new password takes at least 8 characters, at setup, on joining, in a profile or in a reset,
  though a shorter one set before keeps working. Passwords are kept as scrypt digests at OWASP's
  cost, which takes about a quarter of a second of CPU in a Durable Object of its own; digests from
  before scrypt are replaced as their passwords sign in.
- A session lasts until it goes 400 days unused. Changing your email address or password takes
  your current password, so holding someone's session isn't enough to take their account, and
  someone single sign-on signs in without a password isn't given one, so it isn't enough to make
  another way in either. A new password ends your other sessions and forgets their browsers' push
  subscriptions. A password reset, deactivation or ban ends all of a person's sessions within a
  minute.
- Until Ember is set up, only the setup password, or the setup link a deploy printed, opens the form,
  so finding a new deployment's address isn't enough to become its administrator. Tries at the
  password count against one limit for the whole deployment, 10 every 10 minutes, kept in its
  storage, so neither another address nor a restarted Worker starts the count over; past it, the
  right password waits too, though the link doesn't, since its token is too long to guess. Ember
  takes a setup password of any length, so make yours one nobody would guess in a few tries. On
  localhost, and on a Worker with neither, setup is open or closed as [Deploying](#deploying) says.
- `EMBER_GUEST_SIGN_IN=true` lets anyone with the address in with just a name, so keep it to
  `wrangler dev`, as `.dev.vars.example` says.
- `SPARK_ALLOW_DUPLICATE_ROOM_NAMES=true` lets two rooms share a name, which Spark otherwise refuses
  (OSphera/spark#28). Only the e2e suite's server sets it; leave it unset.
- With Open on, anyone who finds the address can make an account, with any email address, create
  rooms unless Must be admin to create new rooms is on, and notify a room with @channel and @here,
  and everyone with @everyone, unless the switches beside it keep those to administrators.
  Turnstile, given its keys, keeps most bots out, and until then its limits keep a flood from
  filling the free plan. The join link has no limits, since its secrecy is the gate: regenerate it
  if it gets out.
- A Resend API key pasted into Set up email is kept encrypted, and never shown again, even to
  administrators: Membership says only that Ember has one. Make it a key with Sending access, as Resend
  suggests, so that one that got out could do no more than send email. A Turnstile secret key given in
  Set up Turnstile and an SFU app's secret given in Set up
  huddles are kept the same way.
- A code to reset a password goes to the account's email address, so whoever reads mail there can
  take the account over, as on most sites. Nobody checks an address is its owner's when someone
  joins, unless they join with an invitation or Email domain, so someone could join with another
  person's address, whose owner could then reset its password. A code is kept only as its digest,
  and at 3 codes an hour and 5 tries each, guessing one would take centuries. The page answers before
  Ember emails anything, so neither what it says nor how soon tells who has an account.
- Email domain lets in whoever can read mail at its domains, so list only domains whose addresses
  your organization hands out: Membership warns of ones anyone can have an address at, such as
  gmail.com. Its page answers the same whether or not an address has an account, emailing someone
  who has one a way to sign in instead, so it tells strangers nothing of who's here.
- The single sign-on provider vouches for the people linked to it, so whoever runs it can sign in
  here as any of them, and while Single sign-on is on, add new ones. Administrators keep their
  passwords, so the provider being down never locks them out. A back-channel logout is taken only
  with a token the provider's published keys sign, for Ember's app.
- A search with words passes over their matches in every open room on the way to a page of the rooms
  it looks in, so it takes longer the more messages elsewhere have the words: about 0.1 to 0.3 ms more
  for each thousand of them, in tests on one machine. It never shows or counts those, and everyone can
  read an open room. The words of private rooms and DMs are kept apart by who can read them, so they
  change nothing of another's search, once the index has kept apart those it took before it knew who
  could read their rooms: the last hour's at once, and the rest up to 3,000 a day, newest first.
- Custom CSS runs on every page for everyone, so it's an administrator's to write, like the rest of
  the workspace, and `EMBER_RECOVERY_TOKEN` can take over any account, so keep it set only while
  resetting a password, as above.
- `/api/health` tells strangers only whether Ember is up; administrators and whoever sends the
  recovery token hear the rest. QR codes (`/qr_code/<id>`) are drawn for people signed in.

If you find a hole in Ember itself, report it privately with GitHub's form rather than in an issue,
as [SECURITY.md](../SECURITY.md) says.

## What it costs

Ember is free, under the MIT license. What it runs on is Cloudflare's, at Cloudflare's prices, as its
pages had them in October 2026:

- **Workers Free** costs nothing, and Ember is built to fit it: its Durable Objects keep their data in
  SQLite, it needs no cron triggers, queues or KV, and it hashes passwords and fetches link previews in
  Durable Objects of their own, since a Worker's request gets only 10 ms of CPU there. The plan's
  allowances are daily, and reset at midnight UTC. The one Ember reaches first is the 100,000 rows a day
  that Durable Objects may write: as measured in October 2026, a message writes about 20 (13 in its
  room, 5 in the search index and 2 in the Workspace), opening a room about 5, a reaction 5, and signing
  in with a password 26. That's 3,000 to 5,000 messages a day, depending on what else people do: about
  100 people a day sending 30 messages each, 500 who send a few, or 30 who chat all day. Once a day's
  rows are written, Ember can't save anything new until midnight UTC. Durable Objects may keep 5 GB in
  all, and pushes past 50 at a time fail, as [Push notifications](#push-notifications) says.
- **Workers Paid** costs $5 a month for the whole Cloudflare account, not per person. Its allowances
  are monthly and far larger, such as 50 million rows written a month, and use past them is billed at
  Cloudflare's rates.
- **Files** go to R2, which stores 10 GB a month free, then charges $0.015 per GB a month, and never
  charges for downloads. Cloudflare Images makes the previews of 5,000 pictures a month free, where
  uploaders' browsers sent none, and on its Paid plan charges $0.50 per 1,000 after that, as
  [Files](#files) says.
- **Email**, if Ember sends it: Resend's free plan sends 3,000 emails a month, at most 100 a day, and
  Cloudflare Email Service includes 3,000 a month on Workers Paid, as [Sending email](#sending-email)
  says.
- **Huddles**, if they're on: Cloudflare's Realtime SFU charges for what it sends to the people in a
  huddle, and nothing for what they send it. The first 1,000 GB a month are free, and it's $0.05 per GB
  after that, as its page had it in November 2026. A voice is about 50 kbps to each person who hears
  it, so five people talking for an hour are sent under half a GB between them, and the free 1,000 GB
  carry about 2,000 such hours a month. At HD, a camera is up to 1.5 Mbps to each person whose tiles
  show it large, so the same five with their cameras on throughout, each seeing the others large,
  are sent up to 13.5 GB more in the hour, and the free 1,000 GB carry about 70 such hours a month.
  Full HD's 3 Mbps doubles that, to 27 GB, about 36 such hours, and Standard's 500 kbps keeps it to
  4.5 GB, about 200 hours. Smaller tiles are sent smaller sizes: 500 kbps for the medium one and
  150 kbps for the small, so twenty people with their cameras on throughout, each in a window that
  shows the others small, are sent up to 26 GB in the hour, or up to 86 where their screens have two
  pixels for each of the page's and are sent the medium size. A camera from Safari or Firefox is up to
  500 kbps to each person who has the huddle open, whatever their tiles. A shared screen is up to
  3 Mbps to each person who has the huddle open, or 1.5 Mbps at Standard, so one shared with the
  other four throughout is up to 5.4 GB more in the hour, or 2.7 GB. Video quality under Huddles
  chooses among them, and turning Cameras and Screen sharing off keeps huddles to voices. A relay for
  strict networks adds nothing to it: Cloudflare's TURN service is free of charge used with the SFU.

Cloudflare's pages have the details: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[R2 pricing](https://developers.cloudflare.com/r2/pricing/) and
[Realtime SFU pricing](https://developers.cloudflare.com/realtime/sfu/pricing/).

## Storage: Durable Object SQLite or D1

`STORAGE_BACKEND` picks where messages live, and with them the rooms, the people and the rest of what
Ember keeps: type it in Deploy to Cloudflare's form, or set it in `wrangler.jsonc`'s `vars`.

- **`do-sqlite`** (the default): each room's Durable Object keeps its messages in its own SQLite
  storage, and the Workspace object keeps what the rooms share in its own. There's nothing to set up,
  reads and writes never leave the object, and no room waits on another, so it scales furthest:
  Durable Objects may keep 5 GB in all on Workers Free, and 10 GB for each room on Workers Paid.
- **`d1`**: everything goes to one D1 database, which you can query in the dashboard or with
  `wrangler d1 execute`, export with `wrangler d1 export`, and restore to any minute of the last 7 days
  (30 on Workers Paid) with Time Travel. It's one database for the whole Ember, which runs one query at
  a time, each a trip from the room's object to the database, and holds at most 500 MB on Workers Free
  and 10 GB on Workers Paid, which Cloudflare can't raise.

Neither choice changes much how many people Ember carries: on Workers Free, D1 has a daily allowance
of rows written of its own beside Durable Objects', which lifts the estimate in
[What it costs](#what-it-costs) from about 100 people a day to about 125. Past that, move to Workers
Paid, whichever you chose. Choose before you set Ember up: nothing moves messages from one to the
other, so switching later starts an empty Ember, to be set up again, and leaves the messages where
they were.

The form makes the D1 database bound as `DB` whatever you type, since it can't make one only for D1;
on `do-sqlite`, the deploy leaves it unbound and empty. From a terminal, set `STORAGE_BACKEND` to
`"d1"` and run `pnpm run deploy`, which makes the database that `d1_databases` names, `ember`, if your
account has none of that name. Each Ember needs a database of its own, so give a second one another
`database_name`.

On `d1`, `pnpm run deploy` applies `apps/worker/migrations/` to the database before the Worker deploys,
which takes a Cloudflare API token that may edit D1. The token Workers Builds makes for a build may
not: if a Deploy to Cloudflare build stops at `wrangler d1`, give its token D1 Edit in the dashboard,
under **My Profile**, **API Tokens**, and retry the build. The deploy also stops, saying why, where
`STORAGE_BACKEND` is anything but `do-sqlite` or `d1`, which the Worker would take for `do-sqlite`, and
where the database holds a set-up Ember that the Worker isn't bound to, as another Ember's would. If
that database is this Ember's own, from before it was on DO SQLite or before its Worker was made again,
set `EMBER_ADOPT_D1_DATABASE` to the database's name in the deploy's environment, a build variable
under the Worker's **Settings**, **Build** for a Deploy to Cloudflare copy, and deploy again. A dry run
(`--dry-run`) leaves the database as it is. For `wrangler dev`, apply the migrations to the database on
your machine with `pnpm --filter @ember/worker d1:migrate:local`.

Both use the same schema (`apps/worker/migrations/`) and the same queries
(`apps/worker/src/store.ts`); only the driver (`apps/worker/src/db.ts`) differs. The Workspace
object's tables follow the same setting. The search index's don't: it keeps every room's messages in
one FTS5 table in the `SearchIndex` object's own storage, since D1 can't export a database that holds
one. [`docs/database.md`](database.md) compares them with Campfire's.
