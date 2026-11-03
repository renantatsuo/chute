# Contributing to chute

## Setup

You need [Bun](https://bun.sh) 1.4.4+. Nothing else: no Node, no Tizen Studio (unless you install on a real TV).

```sh
bun install
bun run dev        # http://localhost:3000/<channel> (web), http://localhost:3000/tv (TV app)
```

The TV app runs in a desktop browser at `/tv`, using the dev server as its API. Remote keys map to: arrows, Enter (OK), Esc (Back), Page Up/Down (CH ▲/▼), Space (Play/Pause), Delete (Red).

## Before opening a PR

```sh
bun run typecheck
bun test
bun run tv:build   # if you touched src/tv, src/shared or scripts
```

CI runs the same checks. In the PR, say how you verified the change, and for TV changes which TV (model, Tizen version) or browser you tried.

## Guidelines

- Keep it small and dependency-free. Bun only: no Node, npm, Vite or Express.
- TypeScript without `any`. Model results and states as discriminated unions (see `ChannelResult`, `PlayerState`).
- Keep logic in pure, tested modules; the `app.ts` files only wire DOM and timers.
- The TV app must keep working on Chromium 56 (Tizen 4.0). The build lowers syntax, but not APIs: see the "Old TVs" note in [CLAUDE.md](CLAUDE.md).
- Tests never hit the network: inject a fake `Fetcher` (`src/shared/fake-fetch.ts`) and use `src/shared/fixtures.ts`.

[CLAUDE.md](CLAUDE.md) describes the architecture and the non-obvious behaviour of Kick's API and streams.

## Releasing

Bump `version` in `package.json`, commit, then push a matching tag (`git tag v0.2.0 && git push --tags`). The release workflow publishes server binaries and the unsigned TV app.
