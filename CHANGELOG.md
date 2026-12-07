# Changelog

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
