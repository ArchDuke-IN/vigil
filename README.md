# vigil

A Discord guild security bot. It answers one question continuously:
**what could go wrong here tonight, and has it already?**

```
/vigil audit          grade the server: over-privileged roles, risky bots,
                      open invites, dangerous webhooks
/vigil watchlist      who holds Administrator and Manage Server
/vigil canary         park a honeypot channel; any write is reported
/vigil lockdown       pull invite creation + kick risky bot perms, reversible
/vigil shield         start mirroring the audit log to a second guild
/vigil posture        one number, 0-100, and what to fix first
```

## Why it exists

A "nuke" is not an exploit. It is a stolen session token held by an
administrator, used in about ninety seconds. You cannot detect the exploit
in progress; you can only shrink the window.

vigil does the four things that actually shrink it:

1. **Grade permissions** before anything happens.
2. **Mirror the audit log to a guild the attacker cannot see.** Discord lets
a bot read audit entries it did not trigger; it does not let you restore
deleted message content. The mirror is the evidence.
3. **Honeypot a channel.** Nobody has a reason to write to
`#do-not-post`. Anything that appears there is a compromised token or a
phishing bot, both of which are actionable immediately.
4. **Stay reversible.** `lockdown` records what it changed and
`lockdown revert` puts it back.

## Setup

```
npm install
cp .env.example .env      # fill DISCORD_TOKEN and CLIENT_ID
npm run register          # register slash commands
npm start
```

The bot needs: `View Audit Log`, `Manage Roles`, `Manage Guild`,
`Manage Channels`, `Kick Members`, `Ban Members`, `Send Messages`,
`Moderate Members`. It does not need `Administrator` — and refusing to ask
for it is the point.

## Design notes

- The **posture score** is deterministic and explained line by line; a number
that cannot be justified is theatre.
- Every finding names the permission and the role, never the person.
- Rate limits and missing permissions are handled as normal conditions.
- No feature in this bot acts against a user outside the guild it is in.
