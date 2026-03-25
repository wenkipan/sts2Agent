# STS2 Agent

中文版: [README.md](README.md)

A local Slay the Spire 2 agent stack built from a C# mod, a TypeScript runner, and an optional browser overlay.

> [!WARNING]
> This repository is currently verified on Linux only. The build scripts and DLL references assume the default Linux Steam install path for Slay the Spire 2.

## Navigation

- [Quick Start](#quick-start)
- [How It Works](#how-it-works)
- [Developer Guide](#developer-guide)
- [Docs](#docs)
- [Troubleshooting](#troubleshooting)

<a id="quick-start"></a>

## Quick Start

This section is for players who want to run the project locally and start a game.

Unless noted otherwise, run commands from the repository root.

### 1. Prerequisites

- Linux with Steam-installed Slay the Spire 2
- `.NET 9 SDK`
- `Node.js` and `npm`
- Your own Anthropic API key

### 2. Configure `.env`

Copy the example file and fill in your API key.

```bash
cp .env.example .env
```

At minimum, set:

```env
ANTHROPIC_API_KEY=your_key_here
```

`STS2_API=http://localhost:5555` is already the default.

### 3. Install agent dependencies

```bash
cd agent
npm ci
cd ..
```

### 4. Build and deploy the mod

```bash
./scripts/build-mod.sh
```

This builds the C# mod in Release mode and copies `sts2-agent.dll` plus `manifest.json` into:

```text
$HOME/.local/share/Steam/steamapps/common/Slay the Spire 2/mods/sts2-agent
```

### 5. Start the agent

```bash
./scripts/run-agent.sh
```

Keep this terminal open while you play.

### 6. Optional: start the overlay

```bash
./display/run.sh
```

Then open:

```text
http://127.0.0.1:7071/overlay.html
```

### 7. Launch the game

- Start Slay the Spire 2 from Steam
- Make sure the `STS2 Agent` mod is present
- Start or continue a run
- The mod will expose `http://localhost:5555`, and the agent will read the current game state from there

<a id="how-it-works"></a>

## How It Works

```text
Slay the Spire 2
  -> mod/ exposes localhost:5555
  -> agent/ reads state and chooses actions
  -> display/ optionally shows logs in a browser overlay
```

- `mod/` exposes a local HTTP API with `GET /phase` and `POST /action`
- `agent/` polls the API, reasons about the current state, and sends actions back
- `display/` tails `logs/run-*.log` and turns them into a browser overlay

<a id="developer-guide"></a>

## Developer Guide

### Repository layout

- `agent/`: TypeScript agent runtime and prompts
- `mod/`: .NET 9 game mod exposing `localhost:5555`
- `display/`: browser overlay server and frontend
- `scripts/`: helper scripts for build, run, and data dump
- `knowledge/`: dumped or generated game knowledge
- `doc/`: API notes, specs, and manual test docs

### Build and verification

```bash
(cd agent && npx tsc --noEmit)
(cd mod && dotnet build -c Release)
curl localhost:5555/phase
```

The minimum verification flow in this repository is:

- `cd agent && npx tsc --noEmit`
- `cd mod && dotnet build -c Release`
- manual API checks against `localhost:5555`

### Useful commands

```bash
./scripts/build-mod.sh
./scripts/run-agent.sh
./display/run.sh
./scripts/dump-gamedata.sh
```

<a id="docs"></a>

## Docs

- [README.md](README.md): Chinese README
- [display/README.md](display/README.md): overlay usage and URL parameters
- [doc/test.md](doc/test.md): manual API test handbook
- [doc/spec.md](doc/spec.md): high-level project architecture
- [knowledge/runtime.md](knowledge/runtime.md): example runtime knowledge output
- [knowledge/insights.md](knowledge/insights.md): accumulated run insights

<a id="troubleshooting"></a>

## Troubleshooting

### `./scripts/build-mod.sh` fails

Check these first:

- Slay the Spire 2 is installed under the default Linux Steam path
- `.NET 9 SDK` is installed
- the game DLLs exist under `data_sts2_linuxbsd_x86_64/`

### `./scripts/run-agent.sh` fails

- Run `cd agent && npm ci` first
- Make sure `.env` exists
- Make sure `ANTHROPIC_API_KEY` is set

### `localhost:5555` is not responding

- Make sure the game is running
- Make sure the mod was built and copied into the game's `mods/sts2-agent` directory
- Use the checks in [doc/test.md](doc/test.md) to confirm `GET /phase` works

### The overlay page is empty

- Start the agent first so logs are produced under `logs/`
- Then run `./display/run.sh`
- For more options, see [display/README.md](display/README.md)
