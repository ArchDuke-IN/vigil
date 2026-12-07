# Security Policy

## Reporting a vulnerability

Do not open a public issue for a vulnerability. Use GitHub's private
advisory form: https://github.com/ArchDuke-IN/vigil/security/advisories/new

Include: the affected command or module, what an attacker gains, and the
smallest reproduction you can. Expect a first reply within 7 days.

## What counts as a vulnerability here

- A permission check in `src/analyze.js` that scores a dangerous role as safe,
  or misses a path to Administrator.
- `/vigil lockdown` that cannot be fully reversed, or reverses the wrong state.
- A secret (token, webhook URL) reaching logs, error messages, or the audit
  mirror channel.
- A way to make the bot act on behalf of a guild it is not installed in.

## Scope

vigil runs only on Discord guilds where it has been installed by an
administrator. It is a defensive tool: it reports on permissions and records
audit-log evidence. It does not attack other servers.

## Required permissions

vigil asks for View Audit Log, Manage Roles, Manage Guild, Manage Channels,
Kick, Ban, Send Messages and Moderate Members. It deliberately does **not** ask
for Administrator. A Discord bot holding Administrator is the single largest
token-theft risk on a server, so this bot refuses that permission by design.
