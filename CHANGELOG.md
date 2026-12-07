# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Breach-surface findings the permission pass could not see: `WEBHOOK_ORPHANED`,
  `WEBHOOK_CLUSTER`, `INTEGRATION_PRESENT`, `INVITE_PERMANENT`,
  `MFA_NOT_REQUIRED`, `JOIN_GATE_NONE`, `CONTENT_FILTER_OFF`,
  `VANITY_PERMANENT`. Each names the object it came from.
- `src/surface.js` fetches webhooks, integrations, invites and settings with
  every source isolated; a missing permission marks that check "not checked"
  instead of scoring as clean.
- `src/store.js` persists state to disk so a lockdown survives a restart.
- `/vigil timeline [hours]` reads the audit log directly and attributes every
  action to the executor that made it, so a bot restarted mid-incident can
  still answer "what happened" and "whose account".
- `AUDIT_BURST` (one executor, 3+ destructive actions inside two minutes) and
  `AUDIT_PRIVILEGE_RUN` (3+ role/webhook/integration grants) findings distinguish
  a nuke from ordinary moderation by shape, not volume.
- `src/restore.js` snapshots roles and channels to `snapshot:<guildId>` on every
  `/vigil posture`, diffs the live guild against it, and plans a restore in
  dependency order: a parent channel is always recreated before its children,
  and a child whose parent is also gone is reported instead of dropped.
- `/vigil restore` shows what a nuke took and in what order it would come back,
  then rebuilds it in that order. A healthy guild skips without touching
  anything; a role or channel that fails is named with Discord's reason while
  the rest of the restore continues. Rebuilt objects get fresh ids, so a second
  run cannot duplicate the first.
- `src/info.js` adds the utility commands. `/vigil bot` reports uptime, gateway
  latency and reach; `/vigil server` reports age, boosts and the join gate,
  naming the verification level in what it actually blocks rather than by its
  Discord enum number, and turning amber when the gate is open; `/vigil user`
  reads account age against join age and flags an account that joined within a
  day of being created. Formatting is pure and tested, so a bad unit or a
  negative size cannot reach a user.
- `splitWatchlist` extracted from the command handler so member classification
  is covered by tests.
- `src/theme.js` holds the one palette. Before it, `report.js` and `info.js`
  each carried their own `TONE` and the `note` grey disagreed between them, so
  the same neutral meant two colours. Every embed colour in `commands.js` was a
  raw hex literal; severity now resolves through `severityTone`, and three
  tests hold it: no severity outside the palette, no two severities sharing a
  colour, and critical distinct from alert.
- 13 new tests covering attribution, burst shape, snapshots, restore ordering
  and watchlist splitting.
- 13 new tests covering the breach checks, the surface fetcher and the store.
- 5 new tests covering uptime units, byte scaling, verification labelling and
  the two embeds that carry a judgement rather than a number.

### Fixed

- `/vigil posture` and `/vigil audit` called `guild.members.fetch()`, which
  spends a rate-limited opcode 8 request (one per 10s) and threw when
  throttled. Both now read the member cache the GuildMembers intent fills.
- Lockdown plans lived only in memory and were lost on restart, making revert
  impossible exactly when an incident forced a restart. Plans are now written
  before any permission is changed, and revert only re-grants what it removed.
- The canary tripped on channel *name*, so a thread or a renamed channel could
  get someone banned. It now matches the armed channel id, persisted.
- `npm run register` pointed at `src/register.js`, which never existed.
- `--register` had no `CLIENT_ID` guard and exited via `process.exit(0)`, which
  crashed libuv on Windows and reported failure on success.

## [0.1.0] - 2026-12-08

First public release. Still pre-1.0: slash commands and embed layout can change.

### Added

- `/vigil posture` — a 0-100 grade of the guild's permission surface, built from
  named findings rather than a heuristic score.
- `/vigil audit` — walks the audit log for privilege escalations, bot additions
  and role grants, and mirrors the evidence to a second guild.
- `/vigil watchlist` — tracks high-risk roles and members between audits.
- `/vigil canary` — plants a honeypot channel; anyone who posts in it is treated
  as holding a leaked or stolen token.
- `/vigil shield` — read-only review of the risky-permission set.
- `/vigil lockdown` — emergency permission freeze, recorded so it can be fully
  reversed with the same command.
- Analysis engine in `src/analyze.js` with finding codes `ADMIN_SPRAWL`,
  `PERM_SHARED`, `BOT_OVERPRIVILEGED` and `EVERYONE_RISKY`.
- 6 unit tests over the analysis engine.

### Notes

- The bot does not request Discord's Administrator permission, by design.
- Audit mirroring requires `MIRROR_GUILD_ID`; without it, evidence stays local.
