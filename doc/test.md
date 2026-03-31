# STS2 Agent 手工验证手册

本文档用于按当前实现手工验证 `mod/` 暴露的 HTTP API。

如果你只是想快速确认接口是否正常，先做“健康检查”和“基础状态检查”；如果你要联调 Agent，再看后面的战斗、奖励和特殊场景验证。

## 前置条件

- 游戏已经启动
- `STS2 Agent` mod 已加载
- 本地 API 已监听 `localhost:5555`
- 机器上有 `curl`
- 推荐安装 `jq`，便于阅读 JSON

下面命令默认从仓库根目录执行。

## 1. 健康检查

```bash
curl -sS localhost:5555/
```

期望：

```json
{"status":"ok"}
```

如果这里就失败，优先检查：

- 游戏是否在运行
- Mod 是否已经部署到游戏的 `mods/sts2-agent` 目录
- 是否有其他进程占用了 `5555`

## 2. 基础状态检查

### 查看当前 phase

```bash
curl -sS localhost:5555/phase | jq '{phase, turn, context}'
```

期望：

- 主菜单时能看到 `phase=main_menu`
- 战斗时能看到 `phase=combat`
- 可交互房间或 overlay 时能看到 `phase=choose`

### 查看完整状态

```bash
curl -sS localhost:5555/phase | jq .
```

重点检查：

- `combat` 时是否有 `player`、`hand`、`enemies`、`potions`、`relics`
- `choose` 时是否有 `context`、`options`、`can_skip`
- `choose` 时是否附带 `run`
- `run.map_graph` 是否存在

只看地图图结构：

```bash
curl -sS localhost:5555/phase | jq '.run.map_graph'
```

## 3. 基础动作验证

### `play_card`

适合做最简单的单牌冒烟测试：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"play_card","card_index":0}' | jq .
```

如果牌需要敌方目标：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"play_card","card_index":0,"target_index":0}' | jq .
```

期望：

- 成功时返回 `ok=true`
- 返回里带新的 `phase`
- 如果还是战斗，则应带新的 `hand` / `player` / `enemies`

### `play_cards`

这是更贴近 Agent 实际使用方式的战斗动作：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"play_cards","sequence":[{"card_index":0},{"card_index":1,"target_index":0}]}' | jq .
```

重点检查：

- 成功时总会有 `played_steps`
- 如果被中途打断，可能出现 `interrupted_by`
- 如果部分成功后失败，返回应包含 `partial=true`

### `end_turn`

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"end_turn"}' | jq .
```

期望：

- 不会停在 enemy turn 的半成品快照
- 返回通常是：
- `phase=combat` 且 `turn=player`
- 或 `phase=choose`
- 或 `phase=game_over`
- 或 `phase=main_menu`

### `use_potion`

无目标药水：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"use_potion","potion_index":0}' | jq .
```

敌方目标药水：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"use_potion","potion_index":0,"target_index":0}' | jq .
```

### `discard_potion`

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"discard_potion","potion_index":0}' | jq .
```

适合验证的时机：

- 奖励页药水栏已满时
- 想确认战斗外也能正常丢药水时

### `choose`

单选：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"choose","index":0}' | jq .
```

多选：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"choose","indices":[0,1]}' | jq .
```

无 index：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"choose"}' | jq .
```

注意：

- `map` 必须传 `index`
- `hand_select` 必须传 `index` 或 `indices`
- 无 index 只适用于可跳过、离开、关闭、推进对白这类上下文

## 4. 高价值场景验证

### 战后奖励 -> 选牌 -> 地图

建议流程：

1. `GET /phase`，确认 `phase=choose` 且 `context=reward`
2. 对未领取奖励执行 `POST choose {index:N}`
3. 如果进入 `card_reward`，执行 `POST choose {index:N}` 或 `POST choose {}`
4. 奖励页结束后执行 `POST choose {}`
5. 再次 `GET /phase`，确认进入 `context=map`

关注点：

- `reward` 下 `can_skip` 是否为 `true`
- `card_reward` 是否支持无 index 跳过
- 回到地图后 `GET /phase` 是否重新带出 `run.map_graph`

### 商店买删卡 -> 进入 `deck_card_select`

建议流程：

1. 进入商店后 `GET /phase`
2. 找到 `type=card_removal` 的 option
3. `POST choose {index:N}`
4. 期望进入 `context=deck_card_select`
5. `POST choose {index:N}` 选中要删除的牌
6. `POST choose {}` 离开商店

关注点：

- 购买删卡后是否正确切换 overlay
- overlay 完成后是否回到商店或后续上下文

### `play_cards` 被 overlay 或 `hand_select` 打断

建议选择一张会触发额外选择的牌，例如升级、弃牌或从其他区域选牌的效果。

验证流程：

1. `GET /phase`，记下当前手牌
2. 调用 `play_cards`
3. 如果返回成功但进入 `choose`
4. 检查是否有：
- `played_steps`
- `interrupted_by`
- 新的 `context`，例如 `hand_select` 或 `simple_card_select`
5. 再用 `choose` 完成后续选择

这是当前最重要的战斗联调场景之一。

### Ancient event 对白推进

当 `GET /phase` 返回：

- `phase=choose`
- `context=event`
- `dialogue_pending=true`

此时验证：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"choose"}' | jq .
```

期望：

- 对白被推进
- 直到对白结束或真正的事件按钮出现

### 奖励页药水已满 -> 丢药水 -> 再领奖

建议流程：

1. 在药水槽满时进入奖励页
2. 点击药水奖励，预期可能返回错误
3. 调用 `discard_potion`
4. 再次领取药水奖励

关注点：

- 失败返回应带明确错误信息
- 丢药水后再次领取应成功

## 5. 关于 `run` 的验证

这是当前很容易踩坑的一点：

- `GET /phase` 的 `choose` 响应会带 `run`
- `POST /action` 的成功返回当前不会带 `run`

推荐验证：

```bash
curl -sS localhost:5555/phase | jq 'has("run")'
curl -sS -X POST localhost:5555/action -d '{"type":"choose","index":0}' | jq 'has("run")'
```

当前期望通常是：

- 第一条为 `true`
- 第二条为 `false`

如果动作执行后还需要完整牌组、地图图结构或最新 `run`，请再调用一次 `GET /phase`。

## 6. 回档功能验证（return_to_main_menu + continue_run）

这两个动作配合使用，允许 agent 在做出错误决策后"回档"到最近一次自动存档点。

### 基础流程

先确认当前在游戏中（非主界面）：

```bash
curl -sS localhost:5555/phase | jq '.phase'
# 期望: "combat" 或 "choose"
```

退出到主界面（不存档）：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"return_to_main_menu"}' | jq .
# 期望: {"ok":true,"phase":"main_menu"}
```

确认到了主界面：

```bash
curl -sS localhost:5555/phase | jq '.phase'
# 期望: "main_menu"
```

从存档恢复：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"continue_run"}' | jq .
# 期望: {"ok":true,"phase":"choose","context":"map",...} 或类似的可决策状态
```

### 验证回档效果

在战斗或事件中做出操作后，不等自动存档就退出：

```bash
# 1. 在战斗中打牌
curl -sS -X POST localhost:5555/action -d '{"type":"play_card","card_index":0}'
# 2. 立刻退出
curl -sS -X POST localhost:5555/action -d '{"type":"return_to_main_menu"}'
# 3. 恢复——应该回到进入战斗前
curl -sS -X POST localhost:5555/action -d '{"type":"continue_run"}' | jq '.phase'
```

### 错误情况

已在主界面时调用 return_to_main_menu：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"return_to_main_menu"}' | jq .
# 期望: {"ok":false,"error":"Already at main menu"}
```

不在主界面时调用 continue_run：

```bash
curl -sS -X POST localhost:5555/action \
  -d '{"type":"continue_run"}' | jq .
# 期望: {"ok":false,"error":"Not at main menu (current phase: combat)"}
```

## 7. 可选：记录 trace 日志

如果你想把手工验证过程同时写入 trace log，可以使用仓库里的包装脚本：

查看状态：

```bash
TRACE_LOG_PATH=./logs/manual-trace.log \
  ./scripts/logged-curl.sh phase | jq .
```

执行动作：

```bash
TRACE_LOG_PATH=./logs/manual-trace.log \
  ./scripts/logged-curl.sh action '{"type":"choose","index":0}' | jq .
```

trace 中会记录：

- 请求方法和路径
- 请求体
- 返回的原始 JSON

## 8. 导出静态数据

验证 `GET /dump/{type}` 是否工作：

```bash
curl -sS localhost:5555/dump/cards | head
curl -sS localhost:5555/dump/relics | head
curl -sS localhost:5555/dump/potions | head
curl -sS localhost:5555/dump/powers | head
```

或直接：

```bash
./scripts/dump-gamedata.sh
```

期望：

- 能成功写出 `knowledge/cards.txt`
- 能成功写出 `knowledge/relics.txt`
- 能成功写出 `knowledge/potions.txt`
- 能成功写出 `knowledge/powers.txt`
