# Mod HTTP API 参考手册

Sts2Agent.dll — 注入游戏进程的 C# Mod，在 `localhost:5555` 暴露 HTTP API。

---

## 游戏环境

- 游戏路径：`~/.local/share/Steam/steamapps/common/Slay the Spire 2/`
- 引擎：Godot 4.5.1（mono）+ .NET 9.0
- Mod 部署：`{游戏路径}/mods/sts2-agent/`（manifest.json + Sts2Agent.dll）
- 存档：`~/.local/share/SlayTheSpire2/steam/76561199283199684/profile1/saves/`
- 日志：`/home/wenki/.local/share/SlayTheSpire2/logs`

### 存档文件

| 文件 | 格式 | 写入时机 |
|------|------|----------|
| `current_run.save` | JSON | 进战斗前、战斗结束后、选牌/导航后 |
| `progress.save` | JSON | 同上 |
| `history/*.run` | JSON | 每局结束后 |

**`current_run.save` 在战斗进行中不写入** — 这就是 Mod 需要直接读取游戏内存的原因。

---

## GET /phase

**唯一的 GET 端点**。返回当前阶段 + 该阶段的完整状态。

### phase 值

只有 4 个 phase：

| phase | 含义 |
|-------|------|
| `combat` | 战斗中（`turn` 字段区分 player/enemy） |
| `choose` | 非战斗选择（`context` 字段标识具体场景） |
| `game_over` | 游戏结束 |
| `main_menu` | 主菜单 |

### choose context 值

| context | 含义 |
|---------|------|
| `map` | 地图选路 |
| `reward` | 战后奖励 |
| `card_reward` | 选牌奖励 |
| `event` | 事件 |
| `shop` | 商店 |
| `rest_site` | 休息站 |
| `treasure` | 宝箱房 |
| `deck_upgrade` / `deck_transform` / `deck_enchant` | 卡牌操作 overlay |
| `deck_card_select` / `simple_card_select` | 卡牌选择 overlay |
| `choose_a_card` / `choose_a_relic` / `choose_a_bundle` | 选择 overlay |
| `crystal_sphere` | 水晶球 overlay |

### 响应结构

#### combat — 战斗状态

```json
{
  "phase": "combat",
  "turn": "player",
  "detail": "ENCOUNTER.CORPSE_SLUGS_WEAK",
  "round": 3,
  "player": {
    "hp": "54/80", "energy": "2/3", "block": 12,
    "powers": [{"id": "POWER.STRENGTH", "amount": 2}]
  },
  "hand": [
    {"index": 0, "id": "CARD.STRIKE_IRONCLAD", "cost": 1, "can_play": true,
     "target_type": "AnyEnemy", "type": "Attack"}
  ],
  "draw_pile_count": 4,
  "discard_pile_count": 3,
  "exhaust_pile_count": 0,
  "enemies": [
    {"index": 0, "id": "MONSTER.NIBBIT", "name": "小啃兽",
     "hp": "22/44", "move_id": "BUTT_MOVE",
     "intent": [{"type": "attack", "damage": 8, "hits": 1}],
     "powers": [{"id": "POWER.ANGER", "amount": 1}]}
  ],
  "potions": [{"index": 0, "id": "POTION.FIRE_POTION"}, null],
  "relics": ["RELIC.BURNING_BLOOD", "RELIC.ARCANE_SCROLL"]
}
```

战斗阶段 **不附带** `run` 对象（战斗 sub-agent 无需 run 上下文）。

#### choose — 统一选择结构

所有 `choose` phase 共享相同的顶层结构：

```json
{
  "phase": "choose",
  "context": "...",
  "options": [...],
  "can_skip": true/false,
  "run": { ... }
}
```

- `options`：当前可选项列表，每项含 `index` + context 特有字段
- `can_skip`：是否可以 skip（跳过/离开/前进）

##### context: map

```json
{
  "phase": "choose",
  "context": "map",
  "options": [
    {"index": 0, "col": 2, "row": 5, "type": "monster"},
    {"index": 1, "col": 4, "row": 5, "type": "elite"}
  ],
  "can_skip": false,
  "run": { ... }
}
```

##### context: reward

```json
{
  "phase": "choose",
  "context": "reward",
  "options": [
    {"index": 0, "type": "gold", "amount": 25, "claimed": false},
    {"index": 1, "type": "potion", "id": "POTION.FIRE_POTION", "claimed": false},
    {"index": 2, "type": "card_reward", "claimed": false}
  ],
  "can_skip": true,
  "run": { ... }
}
```

##### context: card_reward

```json
{
  "phase": "choose",
  "context": "card_reward",
  "options": [
    {"index": 0, "id": "CARD.ARMAMENTS", "type": "Skill", "cost": 1,
     "description": "Upgrade a card in your hand for the rest of combat."},
    {"index": 1, "id": "CARD.CLOTHESLINE", "type": "Attack", "cost": 2,
     "description": "Deal 12 damage. Apply 2 Weak."}
  ],
  "can_skip": true,
  "run": { ... }
}
```

##### context: event

```json
{
  "phase": "choose",
  "context": "event",
  "event_id": "EVENT.SUNKEN_TREASURY",
  "options": [
    {"index": 0, "text": "打开箱子", "enabled": true},
    {"index": 1, "text": "离开", "enabled": true}
  ],
  "can_skip": false,
  "run": { ... }
}
```

##### context: shop

```json
{
  "phase": "choose",
  "context": "shop",
  "gold": 142,
  "options": [
    {"index": 0, "id": "CARD.ARMAMENTS", "cost": 75, "type": "card", "affordable": true,
     "description": "Upgrade a card in your hand for the rest of combat."},
    {"index": 1, "type": "card_removal", "cost": 75, "affordable": true}
  ],
  "can_skip": true,
  "run": { ... }
}
```

##### context: rest_site

```json
{
  "phase": "choose",
  "context": "rest_site",
  "options": [
    {"index": 0, "type": "rest", "enabled": true},
    {"index": 1, "type": "upgrade", "enabled": true}
  ],
  "can_skip": false,
  "run": { ... }
}
```

##### context: treasure

```json
{
  "phase": "choose",
  "context": "treasure",
  "options": [
    {"index": 0, "type": "open_chest"}
  ],
  "can_skip": false,
  "run": { ... }
}
```

开箱后变为遗物选择：

```json
{
  "phase": "choose",
  "context": "treasure",
  "options": [
    {"index": 0, "type": "relic", "id": "RELIC.GOLDEN_IDOL", "rarity": "Rare"}
  ],
  "can_skip": true,
  "run": { ... }
}
```

##### context: overlay（deck_upgrade 等）

```json
{
  "phase": "choose",
  "context": "deck_upgrade",
  "options": [
    {"index": 0, "id": "CARD.BASH", "type": "Attack", "cost": 2,
     "description": "Deal 8 damage. Apply 2 Vulnerable."}
  ],
  "can_skip": false,
  "run": { ... }
}
```

#### game_over / main_menu

```json
{"phase": "game_over"}
{"phase": "main_menu"}
```

### run 对象

`choose` phase 自动附带，包含当前 run 的全局信息：

| 字段 | 说明 |
|------|------|
| `character` | 角色 ID |
| `act` | 当前章节 |
| `hp` | `"当前/最大"` |
| `gold` | 金币 |
| `deck` | 牌组（ID 列表） |
| `relics` | 遗物（ID 列表） |
| `potions` | 药水槽 |
| `map` | 当前地图坐标 `{col, row}`（已访问时） |

---

## POST /action

统一动作入口。**阻塞到动作执行 + 动画播放完毕后返回**。

### 战斗动作

```json
{"type": "play_card", "card_index": 0, "target_index": 0}
{"type": "play_cards", "sequence": [
  {"card_index": 4},
  {"card_index": 3, "target_index": 0},
  {"card_index": 0, "target_index": 0}
]}
{"type": "end_turn"}
{"type": "use_potion", "potion_index": 0, "target_index": 1}
```

`play_cards` 批量执行：按序打出多张牌，遇到无法执行的步骤时停止并返回错误（含已执行步数）。每张牌的 `card_index` 基于**执行时的当前手牌**（前面的牌打出后 index 会变）。

### 选择动作

```json
{"type": "choose", "index": 0}
```

根据当前 context 自动分发。适用于所有非战斗场景：map、event、shop、rest_site、treasure、reward、card_reward、各种 overlay。

多选（仅 overlay confirm 类型，如升级多张卡）：

```json
{"type": "choose", "indices": [0, 1]}
```

不带 index 表示跳过/离开（选牌跳过、奖励关闭、商店/休息站/宝箱房离开等）：

```json
{"type": "choose"}
```

### 返回

返回当前阶段的完整上下文（与 GET /phase 结构一致，额外含 `ok` 字段）：

```json
{"ok": true, "phase": "combat", "turn": "player", "round": 3, ...}
{"ok": true, "phase": "choose", "context": "map", "options": [...], ...}
{"ok": false, "error": "No playable card at index 3"}
```

---

## GET /dump/{type}

导出游戏静态数据。游戏更新后跑一次保存即可。

```bash
curl -s localhost:5555/dump/cards > knowledge/cards.txt
curl -s localhost:5555/dump/relics > knowledge/relics.txt
curl -s localhost:5555/dump/potions > knowledge/potions.txt
curl -s localhost:5555/dump/powers > knowledge/powers.txt
# 或一键: ./scripts/dump-gamedata.sh
```

返回 `text/plain`，每行一条，管道分隔，可 grep 查询。

---

## 线程模型

```
[后台线程] HttpListener
    ↓
[GET /phase] MainThread.Read → 主线程读取所有状态 → 返回响应
[POST /action] MainThread.Execute → 主线程执行 → await 动画完毕 → 返回响应（含上下文）
```

非战斗 UI 操作统一用 `UiHelper.FindAll<T>` 按类型查找节点 + `UiHelper.Click`，不硬编码路径。

---

## Mod 项目配置

```
mod/
├── Sts2Agent.csproj
├── AgentMod.cs          # [ModInitializer] 入口
├── AgentHttpServer.cs   # HttpListener（路由 GET /phase + GET /dump + POST /action）
├── StateReader.cs       # ReadPhase + ReadContext + DetectPhase + FillChoose/FillCombat
├── DataDumper.cs        # GET /dump — 导出 ModelDb 静态数据
├── ActionRouter.cs      # 动作分发（含 play_cards 批量）
└── manifest.json
```
