# 岗位拾取 · JobPick

在招聘页上点一下浏览器扩展图标，岗位就落进本机的岗位库：字段被结构化、原文可回查、投递进度在列表里改。
全部数据留在本机，采集服务只监听 `127.0.0.1`。

## 组成

| 目录 | 内容 |
|---|---|
| `app/` | Electron 桌面端：本地 HTTP 采集服务、模型抽取、校验、存储、列表/详情/待处理/设置、CSV 导出 |
| `ext/` | Chrome / Edge MV3 采集器：读当前页正文与 JSON-LD，POST 给桌面端，失败进 outbox 等重试 |
| `design/` | 三份可点击的静态界面原型（`design/index.html` 是总览，双击即可看） |
| `docs/` | [实现规格](docs/实现规格.md)（契约、数据模型、任务清单）与 [界面设计](docs/界面设计.md) |

扩展不调模型、不存历史；桌面端不加载任何第三方页面。

## 快速开始

```bash
cd app
npm install                      # 首次安装（含 Electron 二进制）
npm run dev                      # 开发态，改渲染层热更新
npm run build && npm start       # 跑构建产物
npm test                         # 33 个用例：薪资归一 / evidence 校验 / 契约 / 管线 / CSV
```

装扩展：`chrome://extensions` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选 `ext/` 目录。

配对：桌面端 → 设置 → 复制「配对 Token」→ 扩展选项页粘贴 → 点「测试连接」，显示 `服务正常` 即可。

之后：任意招聘页点工具栏图标 = 抓取到「未归类」；右键图标 = `抓取到 ▸ 某个目录`。
没配模型也能用——页面里有 JSON-LD `JobPosting` 时走快路径直接结构化；没有就走模型（设置页填 Base URL / Key / 模型名，兼容 OpenAI 格式，可指向本地 Ollama）。

## 目录结构

```
app/
├── src/main/       index / server / queue / llm / process / store / settings / export / ipc
├── src/preload/    contextBridge 白名单
├── src/renderer/   index.html / main.ts / list.ts / detail.ts / settings.ts / pending.ts / fields.ts / style.css
├── lib/            schema（zod）/ extract（JSON-LD）/ verify / salary / dedupe / ipc 类型
└── test/           salary / verify / contract / process / export
ext/
├── manifest.json   key 固定，扩展 ID = ihkidmoobnfencnoikajjegekcioelig
├── sw.js           注入 → 打包 Capture → outbox → flush，角标五态
├── collect.js      注入页面的采集函数（自包含，可 executeScript）
├── outbox.js       断网排队、按索引重建、alarms 每分钟重试
├── menu.js         右键「抓取到 ▸ 目录」，onShown 动态重建
├── options.html/js/options.css
└── vendor/readability.js   Readability 0.5.0 原版单文件
```

## 改代码前要知道的几条

- **正文只存 `captures.jsonl`**，`jobs.json` 只有结构化结论，记录靠 `captureId` 关联。正文写进 `jobs.json` 会让每次改状态都全量重写十几 MB。
- **目录单层**，一个记录只属一个目录（`collectionId` 单值），「未归类」就是 `null`，删目录只把记录退回未归类。状态词表全局一套。
- **本地服务**固定绑 `127.0.0.1`，校验「Origin 是 `chrome-extension://` + `X-Auth-Token` 等于设置里的 Token」，缺一即 401；报文上限 2MB，单 IP 每分钟 60 次。
- **落盘**走 500 ms 合并写 + 临时文件 rename，退出前 `flushSync()`；`jobs.json` 解析失败会改名备份并尝试读 `.tmp`，不清空。
- **渲染层不拼 `innerHTML`**，页面文本一律 `textContent`；API Key 走 `safeStorage` 存 `secrets.bin`，不进 `settings.json`。

## 数据位置

```
%APPDATA%/岗位拾取/
├── jobs.json        记录与目录（轻量，不含正文）
├── captures.jsonl   原始捕获，只追加，按保留天数清理（默认 180 天）
├── settings.json    端口 / Token / 模型 / 保留天数
├── secrets.bin      safeStorage 加密的 API Key
└── errors.log
```

设置页可一键打开这个文件夹。

## 已知限制

- 还没接 `electron-builder` 打包，也没有备份 zip；先按上面的命令跑。
- `jobs.json` 全量加载，超过 5000 条或 30 MB 要换 SQLite（设置页会按 `stats` 提示）。
- 扩展 ID 由 `ext/manifest.json` 的 `key` 决定，固定为 `ihkidmoobnfencnoikajjegekcioelig`；`ext/dev-key.pem` 是对应的本地开发私钥，已在 `.gitignore` 里，不要提交或分发。
