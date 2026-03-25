# STS2 Agent

English version: [README_en.md](README_en.md)

这是一个本地运行的 Slay the Spire 2 Agent 项目，由 C# Mod、TypeScript Agent，以及可选的浏览器 Overlay 组成。

> [!WARNING]
> 当前仓库仅在 Linux 环境验证过。构建脚本和 DLL 引用默认假设你使用的是 Linux 下 Steam 的 Slay the Spire 2 安装路径。

## ~~如何使用~~
~~让你的ai coding工具读一下项目，帮你部署运行,看文档？文档狗都不看~~

## 导航

- [快速开始](#quick-start)
- [工作原理](#how-it-works)
- [开发者指南](#developer-guide)
- [文档导航](#docs)
- [常见问题](#troubleshooting)

<a id="quick-start"></a>

## 快速开始

这一节面向想在本地跑起来并直接开始一局的玩家。

除非特别说明，下面的命令都默认在仓库根目录执行。

### 1. 前置条件

- 已安装 Steam 版 Slay the Spire 2 的 Linux 环境
- `.NET 9 SDK`
- `Node.js` 与 `npm`
- 兼容Anthropic格式的 API key

### 2. 配置 `.env`

复制示例文件，并填入你的 API key。

```bash
cp .env.example .env
```

至少需要配置：

```env
ANTHROPIC_API_KEY=your_key_here
```

`STS2_API=http://localhost:5555` 默认就已经是正确值。

### 3. 安装 Agent 依赖

```bash
cd agent
npm ci
cd ..
```

### 4. 构建并部署 Mod

```bash
./scripts/build-mod.sh
```

这个脚本会以 Release 模式构建 C# Mod，并把 `sts2-agent.dll` 和 `manifest.json` 复制到：

```text
$HOME/.local/share/Steam/steamapps/common/Slay the Spire 2/mods/sts2-agent
```

### 5. 启动 Agent

```bash
./scripts/run-agent.sh
```

游戏运行期间请保持这个终端窗口开启。

### 6. 可选：启动 Overlay

```bash
./display/run.sh
```

然后打开：

```text
http://127.0.0.1:7071/overlay.html
```

### 7. 启动游戏

- 从 Steam 启动 Slay the Spire 2
- 确认 `STS2 Agent` mod 已被加载
- 新开一局或继续现有存档
- Mod 会在本地暴露 `http://localhost:5555`，Agent 会从这里读取游戏状态

<a id="how-it-works"></a>

## 工作原理

```text
Slay the Spire 2
  -> mod/ 暴露 localhost:5555
  -> agent/ 读取状态并选择动作
  -> display/ 可选地在浏览器 Overlay 中显示日志
```

- `mod/` 通过 `GET /phase` 和 `POST /action` 暴露本地 HTTP API
- `agent/` 轮询 API，基于当前状态做决策并回写动作
- `display/` 读取 `logs/run-*.log`，在浏览器里显示 Overlay

<a id="developer-guide"></a>

## 开发者指南

### 目录结构

- `agent/`：TypeScript Agent 运行时代码与提示词
- `mod/`：暴露 `localhost:5555` 的 .NET 9 游戏 Mod
- `display/`：浏览器 Overlay 服务端与前端
- `scripts/`：构建、运行、导出数据等辅助脚本
- `knowledge/`：导出的或运行期生成的游戏知识
- `doc/`：API 说明、规格和手工测试文档

### 构建与验证

```bash
(cd agent && npx tsc --noEmit)
(cd mod && dotnet build -c Release)
curl localhost:5555/phase
```

这个仓库当前最小验证集是：

- `cd agent && npx tsc --noEmit`
- `cd mod && dotnet build -c Release`
- 对 `localhost:5555` 做手工 API 检查

### 常用命令

```bash
./scripts/build-mod.sh
./scripts/run-agent.sh
./display/run.sh
./scripts/dump-gamedata.sh
```

<a id="docs"></a>

## 文档导航

- [README_en.md](README_en.md)：英文版 README
- [display/README.md](display/README.md)：Overlay 使用说明和 URL 参数
- [doc/test.md](doc/test.md)：手工 API 测试手册
- [doc/spec.md](doc/spec.md)：项目整体架构说明
- [knowledge/runtime.md](knowledge/runtime.md)：运行时知识库示例
- [knowledge/insights.md](knowledge/insights.md)：局间积累的经验记录

<a id="troubleshooting"></a>

## 常见问题

### `./scripts/build-mod.sh` 失败

先检查：

- Slay the Spire 2 是否安装在默认 Linux Steam 路径下
- 是否安装了 `.NET 9 SDK`
- `data_sts2_linuxbsd_x86_64/` 下的游戏 DLL 是否存在

### `./scripts/run-agent.sh` 失败

- 先执行 `cd agent && npm ci`
- 确认 `.env` 文件存在
- 确认 `ANTHROPIC_API_KEY` 已填写

### `localhost:5555` 没有响应

- 确认游戏已经启动
- 确认 Mod 已构建并复制到游戏目录下的 `mods/sts2-agent`
- 参考 [doc/test.md](doc/test.md) 里的检查方式，先确认 `GET /phase` 可用

### Overlay 页面没有内容

- 先启动 Agent，让 `logs/` 里产生运行日志
- 再执行 `./display/run.sh`
- 更多参数见 [display/README.md](display/README.md)
