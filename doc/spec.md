# STS2 Agent 项目现状总览

本文描述当前仓库的真实实现，而不是早期设想。当前项目由三个运行部件组成：

- `mod/`：运行在游戏进程内的 .NET 9 Mod，对外暴露本地 HTTP API
- `agent/`：基于 Claude Agent SDK 的 TypeScript 单会话 Agent
- `display/`：可选浏览器 Overlay，用于展示运行日志

当前仓库仅明确验证过 Linux 环境，脚本和 DLL 引用默认使用 Linux 下 Steam 的 Slay the Spire 2 安装路径。

## 整体结构

```text
Slay the Spire 2
  -> mod/Sts2Agent.dll
     -> GET /phase
     -> POST /action
     -> GET /dump/{type}
  -> agent/
     -> sts2 MCP tools
     -> runtime knowledge updates
     -> review prompt on game_over
  -> logs/run-*.log
     -> display/ overlay (optional)
```

## 1. `mod/`：游戏内 HTTP 层

`mod/` 里的 C# Mod 在游戏进程内启动一个固定监听 `localhost:5555` 的 `HttpListener`。

核心职责：

- [AgentMod.cs](../mod/AgentMod.cs)：Mod 入口，启动 HTTP 服务
- [AgentHttpServer.cs](../mod/AgentHttpServer.cs)：路由 `GET /`、`GET /phase`、`GET /dump/{type}`、`POST /action`
- [StateReader.cs](../mod/StateReader.cs)：从游戏运行态和 UI 树读取当前 phase、上下文、战斗信息和选择项
- [ActionRouter.cs](../mod/ActionRouter.cs)：在主线程执行动作，并等待状态稳定后返回
- [DataDumper.cs](../mod/DataDumper.cs)：导出静态游戏数据为 grep 友好的纯文本

当前公开端点：

- `GET /`：健康检查
- `GET /phase`：读取当前完整状态
- `POST /action`：执行动作并返回动作后的本地上下文
- `GET /dump/{type}`：导出 cards / relics / potions / powers

实现上的几个关键点：

- phase 只有 `combat`、`choose`、`game_over`、`main_menu`
- `choose` 不只表示非战斗房间，也包括战斗中触发的手牌选择和 overlay
- `POST /action` 会阻塞到“下一次可交互状态”或“下一次可决策状态”后再返回
- `GET /phase` 的 `choose` 响应包含 `run`；`POST /action` 的响应当前不包含 `run`

## 2. `agent/`：单会话 Agent 层

当前 Agent 不是“主控 + 战斗 sub-agent”的多 agent 架构，而是一个长生命周期的单会话 Claude Agent SDK 查询流。

入口在 [agent/src/main.ts](../agent/src/main.ts)：

- 读取 `.env`
- 初始化日志目录 `logs/`
- 创建 `RuntimeLib`
- 创建名为 `sts2` 的 MCP server
- 启动一个持续运行的 `query(...)` 会话

MCP 工具定义在 [agent/src/game-tools.ts](../agent/src/game-tools.ts)，当前公开的工具是：

- `get_state`
- `map_graph`
- `choose`
- `play_cards`
- `end_turn`
- `use_potion`
- `discard_potion`

说明：

- HTTP API 仍然支持 `play_card`，但当前 Agent 默认暴露给模型的是更高层的 `play_cards`
- `get_state` 在 `game_over` 时会附加 [agent/prompts/review.md](../agent/prompts/review.md) 的复盘提示，驱动 Agent 结束对局后的总结流程
- Agent 的文件工具被限制在知识库目录内，不允许任意读取仓库其他文件

## 3. `knowledge/`：知识层

当前知识层由三类内容组成：

- `knowledge/runtime.md`：本局运行时知识库，由 [agent/src/runtime-lib.ts](../agent/src/runtime-lib.ts) 根据 API 响应自动生成
- `knowledge/insights.md`：跨局积累的经验库，供关键决策时参考
- `knowledge/*.txt`：通过 `/dump/{type}` 导出的静态数据库

`runtime.md` 的行为：

- 只写不读，供 Agent 通过工具读取
- 新局开始时自动重置
- 会记录本局见过的卡牌、遗物、药水、力量描述
- 在战斗中还会写入“当前手牌”摘要

## 4. `display/`：可选观察层

`display/` 不是决策链路的一部分，而是一个可选观察工具：

- [display/server.mjs](../display/server.mjs) 读取 `logs/run-*.log`
- [display/overlay.html](../display/overlay.html) 和相关前端文件在浏览器中展示日志

它适合直播、录屏和人工调试，但 Agent 的实际决策不依赖 overlay。

## 5. 一次典型运行

1. 运行 `./scripts/build-mod.sh`，把 Mod 部署到游戏的 `mods/sts2-agent` 目录
2. 运行 `./scripts/run-agent.sh`，启动 TypeScript Agent
3. 启动游戏，Mod 开始监听 `http://localhost:5555`
4. Agent 先调用 `get_state`
5. Agent 根据 phase 继续调用 `choose`、`play_cards`、`end_turn`、`use_potion` 或 `discard_potion`
6. `RuntimeLib` 随 API 响应持续更新 `knowledge/runtime.md`
7. 如果需要观察过程，可运行 `./display/run.sh`
8. 对局结束后，`get_state` 返回 `game_over`，并附带复盘提示

## 6. 当前对外约束

- 当前仅明确支持 Linux 默认 Steam 路径
- `GET /phase` 才会返回完整 `run` 上下文；如果动作返回后还需要 `run.map_graph` 或完整 deck，需要再调一次 `GET /phase`
- `play_cards` 的 `card_index` 和 `target_index` 都基于“本次调用开始时的快照”
- `choose` 虽然覆盖大多数常见上下文，但 `StateReader` 暴露的 overlay context 并不保证都已经在 `ActionRouter` 中实现

## 相关文档

- [mod-api.md](./mod-api.md)：当前 HTTP API 的权威说明
- [test.md](./test.md)：手工验证与联调手册
- [../README.md](../README.md)：中文根 README
- [../README_en.md](../README_en.md)：英文根 README
