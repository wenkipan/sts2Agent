# Display Overlay

把 `logs/run-*.log` 实时转成 WebSocket 事件流，并在透明 `overlay.html` 中滚动显示。

## Quick Start

```bash
./display/run.sh
```

默认行为：

- 自动选择 `logs/` 下最新的 `run-*.log`
- 启动地址：`http://127.0.0.1:7071/overlay.html`
- WebSocket：`ws://127.0.0.1:7071/ws`

固定某个日志文件：

```bash
./display/run.sh ./logs/run-2026-03-24T05-07-09.log
```

## OBS 使用

在 OBS 里添加 `Browser Source`：

- URL: `http://127.0.0.1:7071/overlay.html`
- Width: `1920`
- Height: `1080`
- 勾选 `Refresh browser when scene becomes active`

透明背景已启用，可以直接叠加到游戏画面。

位置与尺寸调整：

- 右键 Browser Source 选择 `Interact`，在交互窗口里：
- 拖动顶部标题栏可移动位置
- 拖右下角/右侧/底边可调整宽高
- 双击标题栏或点 `reset` 可恢复默认布局
- 布局会自动保存在浏览器本地存储（下次打开保留）

## URL 参数

- `show=think,text,tool,result,meta` 控制显示类别
- `max=120` 最多保留条目数
- `trim=460` 每条最大字符，超出会截断
- `autoscroll=1` 自动滚动（`0` 关闭）
- `md=1` 启用轻量 Markdown 渲染（`0` 关闭）
- `layout=1` 启用拖拽与拉伸（`0` 关闭）
- `minw=360&minh=220` 设置最小宽高
- `ws=ws://127.0.0.1:7071/ws` 自定义 ws 地址

示例：

```text
http://127.0.0.1:7071/overlay.html?show=think,text,tool,result&max=160&trim=520
```

说明：

- 日志中的字面量 `\\n` 会在 display 端解码为真实换行。
- Markdown 支持粗体 `**x**`、斜体 `*x*`、删除线 `~~x~~`、行内代码 `` `x` ``、链接 `[t](https://...)`，以及基础列表/引用行样式。

## Server 参数

```bash
node display/server.mjs --help
```

常用：

- `--port 7071`
- `--logs-dir ./logs`
- `--file ./logs/run-xxxx.log`
- `--poll-ms 250`
- `--history 120`
- `--replay-lines 80`
