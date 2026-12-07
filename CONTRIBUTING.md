# Contributing

## Setup

```sh
git clone https://github.com/ArchDuke-IN/vigil.git
cd vigil
npm install
cp .env.example .env   # then fill in DISCORD_TOKEN and CLIENT_ID
npm test
```

You need a Discord application for manual testing (any empty test guild works).

## The one rule

**Every finding must trace to evidence.** If `score()` drops because of
something, the output has to name the role, channel or permission that caused
it. A number the user cannot audit is a number they cannot trust, so it is
worse than no number at all. Tests in `test/analyze.test.js` enforce this.

## Before you open a PR

- `npm test` passes.
- New behavior that changes a score has a test showing before and after.
- No new permission is requested. If your change seems to need one, open an
  issue first — the permission list in `README.md` is a promise to users.
- No secrets in code, tests or fixtures.
