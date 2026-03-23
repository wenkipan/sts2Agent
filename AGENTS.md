# Repository Guidelines

## Project Structure & Module Organization
`agent/` contains the TypeScript agent runner: runtime code lives in `agent/src/`, and prompt templates live in `agent/prompts/`. `mod/` is the .NET 9 Slay the Spire 2 mod that exposes `localhost:5555`; the core entry points are `AgentMod.cs`, `AgentHttpServer.cs`, `StateReader.cs`, and `ActionRouter.cs`. `display/` hosts the browser overlay (`server.mjs`, `overlay.html`, `overlay.js`, `overlay.css`). `scripts/` holds helper entry points such as `build-mod.sh`, `run-agent.sh`, and `dump-gamedata.sh`. `knowledge/` stores dumped game data, while `doc/` holds design and API notes. Treat `logs/`, `mod/bin/`, `mod/obj/`, `agent/node_modules/`, and `decompiled/` as generated or local-only artifacts.

## Build, Test, and Development Commands
`./scripts/build-mod.sh` builds the mod in Release and deploys it into the local Steam mod directory. `cd mod && dotnet build -c Release` builds without deployment. `./scripts/run-agent.sh` starts the TypeScript agent through `tsx`. `cd agent && npx tsc --noEmit` performs strict type-checking. `./display/run.sh [logs/run-*.log]` launches the overlay at `http://127.0.0.1:7071/overlay.html`. `./scripts/dump-gamedata.sh` refreshes `knowledge/*.txt` from a running local API.

## Coding Style & Naming Conventions
Match the existing file style instead of reformatting unrelated code. TypeScript and browser JavaScript use 2-space indentation, ESM imports, `.js` import suffixes in TS, and camelCase identifiers. C# uses 4-space indentation, PascalCase for public types and methods, camelCase for locals, `_field` for private fields, and nullable reference types are enabled. Shell scripts should keep `set -euo pipefail` and uppercase environment variables such as `STS2_API`.

## Testing Guidelines
No automated test suite is checked in yet. The minimum verification set is `cd agent && npx tsc --noEmit` plus `cd mod && dotnet build -c Release`. For integration work, use the manual API checks in `doc/test.md`, for example `curl localhost:5555/phase` and `curl -X POST localhost:5555/action ...`. For overlay changes, run `./display/run.sh` and verify against a real `logs/run-*.log` file.

## Commit & Pull Request Guidelines
Git history currently contains only `init`, so there is no mature convention to copy. Prefer short imperative commit subjects, optionally scoped, such as `mod: handle choose skip` or `display: persist overlay layout`. Pull requests should state the touched area (`agent`, `mod`, or `display`), list local verification commands, call out any Steam/game-path assumptions, and include screenshots when browser overlay behavior changes.

## Security & Configuration Tips
Keep `.env` local and never commit API keys, logs, or machine-specific paths. The mod project references game DLLs from the default Linux Steam install under `$HOME/.local/share/Steam/...`; adjust locally if needed, but avoid hard-coding personal paths elsewhere.
