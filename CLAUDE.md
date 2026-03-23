# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

STS2 自动爬塔 AI — 通过 C# Mod 暴露游戏状态 HTTP API，Claude Agent SDK (TypeScript) 驱动 ReAct 多 agent 决策。

## Architecture

两层架构，详见 `spec.md`（项目总览 + agent 设计），`mod-api.md`（HTTP API 参考手册），`test.md`（手动测试 curl 命令参考）。

- **C# Mod (`mod/`)**: 注入 Slay the Spire 2 (Godot 4.5.1 + .NET 9.0) 进程，暴露 `localhost:5555` HTTP API
  - GET `/phase`：唯一 GET 端点，返回当前阶段 + 完整状态 + run 上下文
  - POST `/action`：统一动作入口（play_card / end_turn / choose / skip），返回执行后的新状态
  - 只有 4 个 phase：`combat`（turn 区分 player/enemy）、`choose`（context 区分场景）、`game_over`、`main_menu`
  - 所有读写通过 `MainThread.Read/Execute` 调度到 Godot 主线程

- **Agent 层 (`agent/`)**: Claude Agent SDK (TypeScript)，纯 ReAct 驱动，无硬编码控制流（尚未实现）
  - 地图选路、构筑、事件/商店/休息/奖励/战斗、复盘（带整盘上下文）

- **知识库 (`knowledge/`)**: `game_db.json`（客观数据）+ `insights.md`（策略经验），主控复盘时更新（尚未创建）


## Build & Deploy

```bash
# 一键编译 + 部署（推荐）
./scripts/build-mod.sh

# 或手动
cd mod && dotnet build -c Release
cp bin/net9.0/sts2-agent.dll manifest.json ~/.local/share/Steam/steamapps/common/Slay\ the\ Spire\ 2/mods/sts2-agent/
```

输出 DLL：`mod/bin/net9.0/sts2-agent.dll`（注意 AssemblyName 是 `sts2-agent`，不是 `Sts2Agent`）。

Mod 引用三个游戏 DLL（sts2.dll, GodotSharp.dll, 0Harmony.dll），位于 `{游戏路径}/data_sts2_linuxbsd_x86_64/`。

### Decompile Game

```bash
ilspycmd -p -o decompiled ~/.local/share/Steam/steamapps/common/Slay\ the\ Spire\ 2/data_sts2_linuxbsd_x86_64/sts2.dll
```

`decompiled/` 目录按命名空间组织（232 个子目录），查找游戏内部 API 时用 Grep 搜索。

## Key Paths

- 游戏路径：`~/.local/share/Steam/steamapps/common/Slay the Spire 2/`
- Mod 部署：`{游戏路径}/mods/sts2-agent/`
- 存档：`~/.local/share/SlayTheSpire2/steam/76561199283199684/profile1/saves/`
- 游戏日志（包含agent mod输出）：`~/.local/share/SlayTheSpire2/logs/godot.log`
- agent运行日志：`./logs/run-xxxxx.log`
- 反编译源码：`decompiled/`

## Mod Source Structure

```
mod/
├── AgentMod.cs           # [ModInitializer] 入口，启动 HTTP server
├── AgentHttpServer.cs    # HttpListener 后台线程，路由 GET/POST
├── StateReader.cs        # DetectPhase + FillCombat/FillChoose/FillRun 统一状态构建
├── ActionRouter.cs       # POST /action 动作分发（combat actions + choose + skip）
├── MainThread.cs         # CallDeferred 主线程调度（Read 用于 GET，Execute 用于 POST）
├── Sts2Agent.csproj      # .NET 9.0，AssemblyName=sts2-agent
└── manifest.json         # Mod 元数据
```

### Mod Code Patterns

- **线程模型**：`GET /phase` 通过 `MainThread.Read` 调度到主线程统一读取所有状态；POST 动作通过 `MainThread.Execute` 调度。
- **JSON 序列化**：`StateReader` 使用 `System.Text.Json` + `SnakeCaseLower` naming policy，通过匿名对象构造 JSON。
- **UI 交互**：非战斗操作统一用 `UiHelper.FindAll<T>` 按类型查找节点 + `UiHelper.Click`，不硬编码节点路径。
- **动画等待**：POST 动作执行后需等待动画完毕再返回，用 `await ToSignal` 或轮询状态变化。

## Game Internals Reference

常用单例入口（Mod 代码中直接访问）：
- `CombatManager.Instance` — 战斗状态、敌人、回合控制
- `RunManager.Instance` — 当前 run 状态、地图、房间
- `LocalContext.GetMe(RunManager.Instance.DebugOnlyGetState())` — 玩家实体
- `NOverlayStack.Instance` — UI 叠加层（事件/商店/奖励界面检测）

卡牌关键词枚举 `CardKeyword`：Exhaust / Ethereal / Innate / Unplayable / Retain / Sly / Eternal

Phase 检测优先级：CombatManager.IsInProgress → NOverlayStack.Peek() → NMapScreen.IsOpen → RunManager.CurrentRoom → fallback
