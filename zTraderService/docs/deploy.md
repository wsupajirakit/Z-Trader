# Deploying zTraderService with Docker

The stack in `docker-compose.yml` (project name `ztrader`):

| Service   | Image                          | Network       | Published port         | Notes                                                   |
| --------- | ------------------------------ | ------------- | ---------------------- | ------------------------------------------------------- |
| `mongo`   | `mongo:8`                      | `db` (internal) | none                 | auth on, app user has `readWrite` on the app DB only    |
| `service` | built from `Dockerfile`        | `db` + `edge` | `127.0.0.1:6500` | API + dashboard, read-only root FS, non-root, no capabilities |
| `actor`   | built from `../zTraderActor`   | `edge`        | `127.0.0.1:3000` | optional, `--profile actor`. Has no route to MongoDB.   |

`db` is an `internal` network, so it has no route to the host or the internet. MongoDB is reachable only from `service`.

Volumes: `mongo-data` and `mongo-config` (database), `archive` (`/app/archive`, the per-round JSON history,
[kept in bounds](#archive-housekeeping)) and `data` (`/app/data`: `runtime-settings.json`, the risk settings saved
from the dashboard; `day-state.json`, today's trade memory; `ctrader-token.json`, the
[renewed cTrader token](#the-ctrader-token-renews-itself); and `order.log`). Both compose files set
`GOLD_SETTINGS_FILE=/app/data/runtime-settings.json`, and the other two files are written next to it, so all of
it is in the volume.

## Local quick start

Requirements: Docker Engine 24+ with Compose v2 (Docker Desktop is fine).

```bash
cp .env.compose.example .env.compose
# fill in the three required secrets (next section) and the first admin
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps          # mongo and service should be "healthy"
open http://127.0.0.1:6500
```

Always pass `--env-file .env.compose`. Without it, compose falls back to `.env`, which is the config for
running Node directly. Because the required secrets aren't in `.env`, compose stops with an error instead of
starting. To save typing:

```bash
alias dc='docker compose --env-file .env.compose'
```

> [!WARNING]
> Variables exported in your shell take precedence over the env file during interpolation. If your shell
> has, for example, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` exported, the container gets them. Check with
> `docker compose --env-file .env.compose config` before the first `up`.

`.env.compose` contains real secrets. Never commit it. The repo's `.gitignore` already ignores
`.env.*`, except the `*.example` files.

With zTraderActor (the sibling repo must be checked out next to this one, or set `ACTOR_CONTEXT`):

```bash
docker compose --env-file .env.compose --profile actor up -d --build
open http://127.0.0.1:3000
```

The actor calls `http://service:6500` over the internal network with the same `API_KEY`. The service in turn
calls the actor at `ACTOR_URL` (compose default `http://actor:3000`) for the dashboard's Strategy page; without
the `actor` profile that page just reports "Actor unreachable".

Other useful commands:

```bash
dc logs -f service               # follow the app log
dc restart service               # restart, keeps all data
dc down                          # stop and remove containers, KEEPS volumes
dc down -v                       # also DELETES the database and archive volumes
```

The ports bind to `127.0.0.1` by default. Set `HTTP_BIND=0.0.0.0` to open them to your LAN, and
`HTTP_PORT` / `ACTOR_PORT` to change the host ports.

## Generating secrets

Every secret is 32 random bytes in hex. Hex is URL-safe, which matters because the Mongo password is embedded in `MONGO_URI`:

```bash
for v in API_KEY MONGO_ROOT_PASSWORD MONGO_APP_PASSWORD; do echo "$v=$(openssl rand -hex 32)"; done
```

| Variable              | Required | Used by                                                                 |
| --------------------- | -------- | ----------------------------------------------------------------------- |
| `API_KEY`             | yes      | machine API key (zTraderActor, scripts). The app refuses fewer than 32 chars |
| `MONGO_ROOT_PASSWORD` | yes      | the mongo root user. Admin tasks and backups only, never the app        |
| `MONGO_APP_PASSWORD`  | yes      | the `ztrader` user the app connects as                                  |

If one of them is missing, compose stops with a message like
`required variable MONGO_APP_PASSWORD is missing a value`.

The image itself contains no secrets. `.dockerignore` keeps every `.env*` file out of the build context,
and all secrets are injected at runtime as environment variables.

## The first admin

On the first start, when the `users` collection is empty, the app creates an admin from
`BOOTSTRAP_ADMIN_USERNAME` / `BOOTSTRAP_ADMIN_PASSWORD`. The username is 3-32 chars of `a-z 0-9 . _ -`,
and the password is at least 9 chars.

1. Set both in `.env.compose` and start the stack. The log shows
   `created bootstrap admin "<name>" — remove BOOTSTRAP_ADMIN_* from the environment now`.
2. Log in at `/`, then create the real users on the Users page.
3. Remove both variables from `.env.compose` and run `dc up -d` to apply.

Recovery or extra users from the CLI. The password is read from the terminal, not from the arguments:

```bash
dc exec service node dist/cli/create-user.js --username alice --role admin
```

The image has no `npm`, so call `node dist/cli/create-user.js` directly instead of `npm run user:create`.

## Backups

The database (as root, which can read everything; the dump goes to a file on the host):

```bash
dc exec -T mongo sh -c 'mongodump --quiet --archive --gzip \
  -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin \
  --db "$MONGO_APP_DB"' > "ztrader-$(date +%Y%m%d-%H%M).archive.gz"
```

Restore (this replaces the app database's collections):

```bash
dc exec -T mongo sh -c 'mongorestore --quiet --archive --gzip --drop \
  -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin \
  --nsInclude "$MONGO_APP_DB.*"' < ztrader-YYYYMMDD-HHMM.archive.gz
```

The `data` and `archive` volumes:

```bash
docker run --rm -v ztrader_data:/v:ro -v "$PWD":/backup alpine tar czf /backup/data.tgz -C /v .
docker run --rm -v ztrader_archive:/v:ro -v "$PWD":/backup alpine tar czf /backup/archive.tgz -C /v .
```

Credentials are expanded inside the mongo container, so they never show up in your shell history.
Store the dumps somewhere other than the Docker host.

`data.tgz` contains `ctrader-token.json`, the live cTrader access and refresh tokens: store it like a password.
A `data` volume restored from a backup taken before the last renewal brings back a token pair that no longer
works; after such a restore, [set a new pair](#the-ctrader-token-renews-itself).

## Upgrades

```bash
git pull
dc build --pull service          # --pull refreshes the base images (Alpine and MongoDB fixes)
dc up -d                         # recreates only what changed; volumes are kept
dc ps && curl -fsS http://127.0.0.1:6500/health/ready
```

- Take a database backup first.
- To roll back, check out the previous commit and run `dc up -d --build` again. To keep the old image
  around instead, build with a tag, for example `IMAGE_TAG=$(git rev-parse --short HEAD)`.
- Image metadata: `IMAGE_VERSION` and `GIT_REVISION` become OCI labels, visible with
  `docker image inspect ztrader-service:local`.
- Node is pinned to a patch release (`node:26.13.1-alpine` in both Dockerfiles, `engines` in the three
  `package.json` files). On every Node 26 security release, bump those and redeploy; the running
  version is on the first line of the service log. `npm audit` must report 0 vulnerabilities in
  `zTraderService`, `zTraderService/web` and `zTraderActor` before a deploy.
- `mongo:8` follows 8.x minor releases. Before moving to a new major version (9), back up, read the
  MongoDB upgrade notes, and check `featureCompatibilityVersion`.

### Rotate the database password

`docker/mongo/init-app-user.js` runs only when the `mongo-data` volume is empty. Changing
`MONGO_APP_PASSWORD` later does not change the user. Change it in MongoDB first, then in the env:

```bash
export NEW_PW=$(openssl rand -hex 32)
dc exec -T -e NEW_PW mongo sh -c 'mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" \
  --authenticationDatabase admin \
  --eval "db.getSiblingDB(process.env.MONGO_APP_DB).changeUserPassword(process.env.MONGO_APP_USER, process.env.NEW_PW)"'
# put the same value in MONGO_APP_PASSWORD in .env.compose, then:
dc up -d && unset NEW_PW
```

`dc up -d` recreates `mongo` (its healthcheck uses the new password) and `service` (new `MONGO_URI`).
The root password works the same way:
`db.getSiblingDB("admin").changeUserPassword(process.env.MONGO_INITDB_ROOT_USERNAME, process.env.NEW_PW)`,
then update `MONGO_ROOT_PASSWORD`.

## Deploying on Coolify (one deployment, one domain)

The repository root holds a compose file made for Coolify: [`docker-compose.yml`](../../docker-compose.yml). It
builds and runs the whole stack from one resource:

| Service | Built from | Public | Role |
|---|---|---|---|
| `service` | `zTraderService/` (API + dashboard in one image) | **the only domain**, port 6500 | trading service, dashboard, REST + SSE |
| `mongo` | `zTraderService/docker/mongo/` (mongo:8 + app-user init script) | no | database, on an internal network only |
| `actor` | `zTraderActor/` | no | legacy strategy loop, driven from the dashboard's Strategy page |

The browser only ever talks to the one domain: the dashboard, `/api/*` and the chart's Server-Sent Events are
all served by `service`. No port is published on the server. Coolify's proxy (Traefik) reaches `service`
over the resource network.

### Steps

1. **New resource** → your Git repository and branch → build pack **Docker Compose**. Base directory `/`,
   compose file `/docker-compose.yml`.
2. **Environment variables.** Coolify generates these on the first deploy and keeps them; leave them alone:
   `SERVICE_PASSWORD_64_MONGOROOT`, `SERVICE_PASSWORD_64_MONGOAPP` (database passwords, letters and digits
   only, so they are safe in the MongoDB URI), `SERVICE_PASSWORD_64_APIKEY` (machine API key shared by
   `service` and `actor`) and `SERVICE_URL_SERVICE_6500` (the generated domain). After the first load of the
   compose file, open Environment Variables and check that each `SERVICE_*` value is filled in — an empty
   `SERVICE_PASSWORD_64_APIKEY` makes `API_KEY` empty and the app refuses to boot. Set these yourself:

   | Variable | Required | Value |
   |---|---|---|
   | `APP_ID`, `APP_SECRET`, `ACCESS_TOKEN` | yes | cTrader Open API application and access token |
   | `REFRESH_TOKEN` | yes, to run unattended | renews the access token, which lasts about 30 days ([below](#the-ctrader-token-renews-itself)). The deploy does not stop without it; the start-up log warns |
   | `DEMO_ACCOUNT_ID` | yes for DEMO | cTrader account id (`LIVE_ACCOUNT_ID` for LIVE) |
   | `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_PASSWORD` | first deploy | first admin; delete both after the first start and redeploy |
   | `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` | no | AI layer (TA only without them) |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | no | notifications |
   | `TV_AUTH_TOKEN` or `TV_USERNAME` / `TV_PASSWORD` | no | TradingView sign-in for chart data |
   | `CTRADER_ACCOUNT_MODE`, `CTRADER_ALLOW_LIVE` | no | stay `DEMO` / `false` until you mean real money (see below) |
   | `GOLD_ARCHIVE_GZIP_AFTER_DAYS`, `GOLD_ARCHIVE_KEEP_DAYS` | no | [archive housekeeping](#archive-housekeeping): `1` and `30` when left empty |
   | `GOLD_RESUME_LOOP` | no | `true`: a loop that was running when the container stopped runs again when it comes back, and a stopped one stays stopped. Left empty, the loop is off after every restart ([go-live.md](go-live.md), section 4) **One switch for everything:** the Actor's loop (Sonic/Scalper) takes it too (`RESUME_ENGINE` in `docker-compose.yml`, state in the `actor-data` volume), so a redeploy brings back every loop that was running and leaves stopped ones stopped. Every Start and Stop is saved whether the switch is on or not (the Actor: whenever `ENGINE_STATE_FILE` is given, as the compose file does), so setting the switch while a loop runs and redeploying keeps it running. To check that the switch reached the container: the Bot page, Execution control, "After a deploy or restart", and the System log line at every start. |

   The root compose file hands the app the variables it names under `environment:`. Whether Coolify also
   passes a variable that the file does not name depends on the Coolify version: after a deploy, check the
   container's environment before relying on a `GOLD_*` variable that is not in that list. Risk settings and
   profiles do not need a variable: a profile carries its limits, what it trades, the AI check and the order
   rules, is applied on the dashboard or with `POST /gold/risk-profiles/apply` (API key), and is saved in the
   `data` volume.

   `TRUST_PROXY=1` is fixed in the compose file: Traefik is one hop in front, so the app sees HTTPS, issues the
   `__Host-` Secure session cookie and logs real client IPs. A missing required value stops the deploy with
   the variable's name.
3. **Domain.** Coolify fills the domain of `service` from `SERVICE_URL_SERVICE_6500`. To use your own, set it
   on `service` in the Domains section as `https://trader.example.com:6500` (the `:6500` is the container
   port; visitors use plain HTTPS). Give no domain to `mongo` or `actor`.
4. **Build options.** Turn on *Include Source Commit in Build*. The commit is then recorded with every
   analysis round and order (`APP_COMMIT`).
5. **Deploy.** The log should show `zTrader ready on :6500 (DEMO, production)`. Then check:

   ```bash
   curl -fsS https://trader.example.com/health/ready                                       # {"status":"ok"}
   curl -s -o /dev/null -w '%{http_code}\n' https://trader.example.com/api/dashboard/status # 401
   ```

   Sign in with the bootstrap admin, delete `BOOTSTRAP_ADMIN_*` in Coolify and redeploy.

### Notes

- **Persistence.** The named volumes `mongo-data`, `mongo-config`, `archive` (every analysis round) and
  `data` (dashboard settings, risk profile marker, today's trade memory, the renewed cTrader token, order log)
  survive redeploys. Coolify prefixes them with the resource id. Don't delete them, and schedule backups (see
  above). Once the token has been renewed, deleting `data` deletes the only working cTrader token.
- **Start order.** `mongo` must be healthy (its healthcheck logs in as the app user) before `service` starts,
  and `service` must be healthy before `actor` starts. Health comes from the images' own checks
  (`/health/ready` = HTTP up and MongoDB answering).
- **One replica.** The trading loop and the cTrader socket are single-instance. Never scale `service`.
- **Shutdown.** Coolify sends SIGTERM; `tini` passes it on and `stop_grace_period: 30s` lets Nest close the
  cTrader socket and MongoDB.
- **Hardening.** `service` and `actor` run as the `node` user on read-only root filesystems with every Linux
  capability dropped; `mongo` sits on an internal network with no route out.
- **Not on Coolify?** Run `zTraderService/docker-compose.yml` with an `.env.compose` instead (see
  [Local quick start](#local-quick-start)); it publishes the ports on 127.0.0.1 and starts the actor only
  with `--profile actor`.

## The cTrader token renews itself

The access token cTrader issues lasts about 30 days. It used to be a static variable: when it ran out, the
sign-in failed with `CH_ACCESS_TOKEN_INVALID` once a minute until someone exchanged the refresh token by hand.
The service now does that exchange itself (`src/ctrader/ctrader-token.service.ts`).

- **When.** (a) cTrader rejects the token at sign-in (`CH_ACCESS_TOKEN_INVALID`, `OA_AUTH_TOKEN_EXPIRED`): the
  token is renewed and the reconnect signs in with the new one. (b) A timer, one minute after start-up and
  then every six hours, renews a token whose expiry is known and less than five days away; within ten seconds
  the open session is dropped and signed in again with the new token, a gap of about five seconds. The expiry
  is known only for a
  token the service has renewed itself, so the token from the environment is renewed by (a) the first time,
  after one rejected sign-in. There is never more than one attempt in ten minutes.
- **Where the pair is kept.** `ctrader-token.json` in the `data` volume (next to `GOLD_SETTINGS_FILE`), mode
  0600, or the file named by `CTRADER_TOKEN_FILE`. A renewal replaces the refresh token too, and the old one
  stops working at once. So the service first checks that it can write to that directory (if it cannot, the
  refresh token is not spent), and writes the new pair there before anything uses it.
- **Which token is used.** The store when it exists, otherwise `ACCESS_TOKEN` / `REFRESH_TOKEN`. After the first
  renewal the two variables hold dead values; leave them as they are. One exception lets you hand the service
  a new pair without touching the volume: an `ACCESS_TOKEN` that differs from the one the environment held
  when the store was written is taken as newer and tried first. If cTrader rejects it and its refresh token
  cannot renew it (an old value put back by mistake), the service goes back to the pair in the store and says
  so in the log.
- **What you see.** At start-up: `cTrader access token from the store (data/ctrader-token.json), valid until …`
  or `… from the environment, expiry unknown: it is renewed when cTrader rejects it`. On a renewal:
  `cTrader access token renewed (…), valid until …; saved to data/ctrader-token.json`, in the log and on
  Telegram. On a failure: an error line for every attempt and a Telegram warning at most every six hours,
  which says whether the bot is signed out now or will be when the current token expires. No log line or
  message ever contains a token.
- **When it needs you.** The message says `could not be renewed`. The usual reasons: `REFRESH_TOKEN` was never
  set (the start-up log warns); the access was revoked in the cTrader ID settings; or the chain of refresh
  tokens broke, which happens when an answer of the token endpoint is lost on the way, when the `data` volume
  is restored from an old backup, or when a second installation uses the same pair. Create a new token pair
  for the application (cTrader Open API portal), set `ACCESS_TOKEN` and `REFRESH_TOKEN`, and redeploy. The
  store does not have to be deleted.
- **One installation per token pair.** A renewal by one installation ends the pair of every other installation
  that shares it. A laptop and a server must each have their own pair. Whether cTrader keeps two pairs of one
  application and one cTrader ID valid side by side has not been tested here: check it before both run.
- A token that cTrader issued and then rejects all the same (typically one that was not granted for the
  account in `DEMO_ACCOUNT_ID` / `LIVE_ACCOUNT_ID`) is not renewed again for six hours; the message says so.

Renewal by this code has been tested against a stub of the token endpoint only. The first renewal against
cTrader itself is due when the token set on 30 Nov 2026 expires, about 30 Dec 2026.

## Archive housekeeping

Every analysis round is one JSON file of about 600 kB under `/app/archive/<mode>/`: about 200 MB a day with the
loop on. Two minutes after start-up and once a day the service tidies it:

| Setting | Default | Effect |
|---|---|---|
| `GOLD_ARCHIVE_GZIP_AFTER_DAYS` | `1` | a round older than this becomes `<name>.json.gz`, about a quarter of the size. The dashboard and the API read it as before, under the same name. `0` = never |
| `GOLD_ARCHIVE_KEEP_DAYS` | `30` | a round older than this is deleted. `0` = keep for ever |

- An empty value is the default, not "off" (the root compose file passes empty values). A value that is not a
  number of days is reported in the log; a mistyped `GOLD_ARCHIVE_KEEP_DAYS` deletes nothing.
- A round's age is the time in its file name, not the file's modification time.
- Only regular files named `<yyyymmdd>_<hhmmss>_<mode>.json` or `.json.gz`, directly inside `scalp/`,
  `intraday/`, `swing/` and `position/`, are touched. Other files, sub-folders and links are left alone.
- One line per run, for example: `archive housekeeping: 412 gzipped (250.1 MB to 37.8 MB), 380 deleted,
  0 failed, 11204 left as they are; gzip after 1 day, delete after 30 days; 6.3 s`.
- With the defaults the volume settles at roughly 1.5 to 2 GB: up to two days of plain rounds and four weeks of
  gzipped ones (181 real rounds: 110.5 MB to 25.4 MB in 2.0 s, the event loop never held for more than 7 ms).
  An order older than `GOLD_ARCHIVE_KEEP_DAYS` keeps its own record in MongoDB (configuration,
  market at send time); only its link to the full round answers `404`.
- On a development machine whose archive feeds the regression suite or a backtest, set
  `GOLD_ARCHIVE_KEEP_DAYS=0` before the first start, or rounds older than 30 days are deleted two minutes
  after it. Those tools read plain `.json` files only: gunzip what they should see, or set
  `GOLD_ARCHIVE_GZIP_AFTER_DAYS=0` there as well.

## Enabling LIVE trading (real money)

Read [go-live.md](go-live.md) first: what to expect from a real account, the DEMO run that comes before it,
and how to stop. This section is only the switch itself.

LIVE needs **both** switches. `CTRADER_ACCOUNT_MODE=LIVE` without `CTRADER_ALLOW_LIVE=true` refuses to boot
(`CTRADER_ALLOW_LIVE=true` on its own changes nothing):

```
Invalid environment:
  - CTRADER_ACCOUNT_MODE=LIVE also requires CTRADER_ALLOW_LIVE=true (real money safety interlock)
```

1. Run on DEMO first, and confirm that orders, risk limits and the daily stop behave as expected.
2. Set `LIVE_ACCOUNT_ID` and an `ACCESS_TOKEN` that is authorised for the live account.
3. Set both:

   ```bash
   CTRADER_ACCOUNT_MODE=LIVE
   CTRADER_ALLOW_LIVE=true
   ```

4. Apply with `dc up -d` (or redeploy on Coolify). The log line and the dashboard badge should both say
   `LIVE`.
5. Check the risk settings on the dashboard before starting the loop. Values saved from the dashboard
   persist in the `data` volume and take precedence over the environment.

To go back to DEMO, set `CTRADER_ACCOUNT_MODE=DEMO` (or remove both variables) and run `dc up -d`.

## cTrader accounts saved in the app

Since 18 Dec 2026 the account the service signs in with can also be chosen in the web app: **Settings,
cTrader account**. Nothing has to be changed for an installation that does not use it: with nothing selected
there, the service signs in with the account of the environment exactly as before (same variables, same
`ctrader-token.json`, same log lines).

- **The list.** The account of the environment comes first, marked "environment". Below it, the accounts an
  admin saved: a label, DEMO or LIVE, the account id (`ctidTraderAccountId`), and optionally an access token
  and a refresh token. One account is selected at a time.
- **Tokens.** Leave both token fields empty when the account is under the same cTrader login as the server's
  tokens: it then signs in with the server's tokens, which stay in one place. Tokens entered for an account
  are its own chain: they renew by the same rules as the server's and the renewed pair is written back to
  the account's record, never to `ctrader-token.json`. The same tokens cannot be saved in two places (a
  renewal replaces them and would break the other copy); the app refuses that.
- **The application.** Every account signs in under a cTrader Open API application, and the form asks which:
  **from the server's environment** (`APP_ID` / `APP_SECRET`; the default, shown with the last four
  characters of `APP_ID`, and offered only when both are set) or **its own** (a client id and a client
  secret entered in the app). Neither is forced, and nothing changes for an account that stays on the
  server's: its record holds nothing about an application, as before. The list says which one each account
  uses. Its own application is used for the application sign-in on every connection and for every token
  renewal of that account; the environment account and accounts on the server's application use `APP_ID` /
  `APP_SECRET` exactly as before.
  - Tokens are issued to one application. An account with its own application therefore needs its own
    tokens (the server's tokens belong to the server's application), and a change to another application
    comes with the tokens that application issued. Going back to the server's application takes tokens
    issued to it, or the server's tokens. The app refuses the combinations that cannot work and says why.
  - The client id of the server's own application is not entered a second time: choose the server's.
  - The application is fixed for the life of the process, like the account. For the account the service
    started with, a change of application (or of its secret) is **refused** until another account is
    selected and the service restarted. It is not applied "at the next restart": the running process
    keeps renewing the tokens it started with under the application it started with, and a renewed pair
    written back would overwrite the tokens of the new application. New tokens for the same application
    are still accepted at once.
- **At rest.** The tokens, and the client id and client secret of an account's own application, are stored
  in MongoDB (`ctrader_accounts`) encrypted with AES-256-GCM, each bound to its record and field. The key is
  derived from `API_KEY`. If `API_KEY` is replaced, they no longer open: the account says so in the list and
  they have to be entered again. No API answer, audit row, activity line or log line carries a token or a
  client secret; the list shows "set" and the last four characters of a token or of a client id, and of a
  client secret only whether it is saved.
- **Selecting an account** (admin; a LIVE account also needs the word `LIVE` typed, and every attempt is in
  the audit log as `ctrader_account.activate`). It is refused while the loop runs, while the Actor's strategy
  loop runs, and while the account in use has a waiting order or a position the bot opened. What cannot be
  checked (the service is not signed in, the Actor does not answer) is named and has to be accepted.
- **It takes effect at the next start.** Selecting signs the service out of cTrader at once and it stays out
  until it is restarted (`dc restart app`, or Restart in Coolify); the panel and `GET /api/dashboard/status`
  (`account.held`) say so. The service keeps the state of the account it trades on in memory in many places;
  a restart is the one reset that cannot miss any of it. Selecting the account the service started with
  again undoes the change without a restart.
- **The loop stays off** after a change, whatever `GOLD_AUTOMATE_ENABLED` and `GOLD_RESUME_LOOP` say, until
  Start is pressed.
- **Nothing of one account is read as another's.** Ledger rows, order records, the saved loop state and the
  day's trade memory carry the account (`<MODE>:<account id>`) when it is not the account of the
  environment; the trade log, its totals and the positions the bot manages are those of the account in use.
  The risk settings and the round tally are shared by all accounts: check the risk settings against the
  balance of the account before starting the loop.
- **When the selection cannot be used** (its record is gone, its tokens do not open, the database cannot be
  read at start-up) the service does not sign in at all and says why. It never falls back to another
  account. The panel, the System log and the start-up log say what to do, step by step; an account whose
  tokens or application cannot be read is mended in place ("Change", enter them again, restart).
- **Test connection.** Every row has a "Test connection" button (operator and admin). It signs in to cTrader
  as that account on a connection of its own, to the endpoint of the account's mode and no other, reads
  (the application sign-in, the accounts the token grants, the account sign-in, the account details) and
  closes. It changes nothing, places no order and never renews a token: an expired token is reported as
  expired, with what to do. The window shows success or failure, each step with the time it took, the
  balance, currency, leverage and broker when it worked, and otherwise the reason in words with numbered
  steps; the result can be copied as text and holds no secret. For the account the service is signed in
  to, the test stops before a second sign-in (which could end the session of the bot) and says so.
- **Every refusal says what to do.** A change the app refuses comes with numbered steps to get there (which
  tab, which button, when to restart, when to press Start), shown in the form or in a window that stays
  open. The form checks what it can before anything is sent. After a change that worked, the steps that
  remain (restart the service, then press Start on the Bot page) stay on the panel until they are done.
- **`CTRADER_ALLOW_LIVE`** still guards `CTRADER_ACCOUNT_MODE=LIVE` in the environment, unchanged. A LIVE
  account saved in the app is guarded by the admin role, the typed word, the audit entry and the restart.

## Security properties of the image and stack

- Multi-stage build on `node:26.13.1-alpine` (pinned, see Upgrades). The runtime image contains only `dist/`, `web/dist/`, `proto/`,
  `package.json` and production `node_modules`. It has no sources, dev dependencies, npm/yarn or npm cache.
- The app runs as `node` (uid 1000). Its code is owned by root, so the process can't modify it. Only
  `/app/archive`, `/app/data` and a `/tmp` tmpfs are writable (`read_only: true`).
- `cap_drop: ALL` and `no-new-privileges` on `service` and `actor`.
- The `HEALTHCHECK` probes `/health/ready`, which pings MongoDB, so the container shows as unhealthy
  while the database is down.
- MongoDB has auth on and no published port, and sits on an internal network. The app's user can't read
  `admin`, other databases, or manage users.
- Container logs rotate (json-file, 5 × 10 MB per container).

## Troubleshooting

| Symptom                                                  | Cause / fix                                                                                   |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `required variable … is missing a value`                 | `--env-file .env.compose` missing, or the secret is empty                                     |
| `service` waits forever on `mongo`                       | `dc logs mongo`. Usually `MONGO_APP_*` changed after the volume was created (see Rotate)      |
| `Authentication failed` in the app log                   | `MONGO_APP_PASSWORD` no longer matches the user inside the volume (see Rotate)                |
| login works on http://127.0.0.1 but not behind the proxy | set `TRUST_PROXY=1`                                                                           |
| `dashboard bundle not found`                             | the image was built without `web/` (check `.dockerignore`)                                    |
| a tuning variable seems ignored                          | compose passes it only when it's set, and only if `docker-compose.yml` names it under `environment:`. Uncomment it in `.env.compose` (or add it to the compose file), then run `dc up -d` |
| `cTrader error CH_ACCESS_TOKEN_INVALID` once a minute, `could not be renewed` | the access token expired and the renewal failed; the line says why. Usually `REFRESH_TOKEN` is missing or no longer valid: set a new `ACCESS_TOKEN` and `REFRESH_TOKEN` and redeploy (see [the token](#the-ctrader-token-renews-itself)) |
| `cTrader rejects the token it issued at …`               | the token pair is valid but not for this account: check `DEMO_ACCOUNT_ID` / `LIVE_ACCOUNT_ID`, `CTRADER_ACCOUNT_MODE`, and the accounts ticked when the token was created |
| `renewed but could not be saved`                         | the `data` volume is full or read-only. The token works until the next restart, so do not restart: free the volume first. The save is retried every five minutes and logs `cTrader access token saved to …` when it works |
| Coolify: `container service-… is unhealthy` seconds after `Started`, `dependency failed to start` | the `service` process exited (Docker marks a stopped container unhealthy; a probe failing inside the 90 s start period never does). Read its own log: `docker ps -a \| grep service-` then `docker logs <container>`. The usual line is `Invalid environment: …` — most often an empty `API_KEY` because the `SERVICE_PASSWORD_64_APIKEY` magic variable was not generated (fill it in Coolify's Environment Variables, `openssl rand -hex 32`), or `BOOTSTRAP_ADMIN_*` set only one of the two / password shorter than 9, or `SESSION_COOKIE_SECURE` not one of `auto`/`true`/`false` |
