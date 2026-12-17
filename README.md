# 岗位拾取 · JobPick

在招聘页上点一下浏览器扩展图标，岗位就落进本机的岗位库：字段被结构化、原文可回查、投递进度在列表里改；
填好简历后还能按 HR 初筛口径生成匹配度报告与修改建议。
全部数据留在本机，采集服务只监听 `127.0.0.1`。

## 界面预览

| 岗位库 | 匹配度报告 |
|---|---|
| ![岗位库](docs/screenshots/app-list.png) | ![匹配度报告](docs/screenshots/app-match-report.png) |
| **简历导入** | **简历修改建议** |
| ![简历导入](docs/screenshots/app-resume-import.png) | ![简历修改建议](docs/screenshots/app-match-suggestions.png) |

## 组成

| 目录 | 内容 |
|---|---|
| `app/` | Electron 桌面端：本地 HTTP 采集服务、模型抽取、简历匹配度、校验、存储、列表/详情/待处理/设置、CSV 导出 |
| `ext/` | Chrome / Edge MV3 采集器：读当前页正文与 JSON-LD，POST 给桌面端，失败进 outbox 等重试 |
| `design/` | 三份可点击的静态界面原型（`design/index.html` 是总览，双击即可看） |
| `docs/` | [实现规格](docs/实现规格.md)、[界面设计](docs/界面设计.md) 与 `screenshots/` 实际界面截图 |

扩展不调模型、不存历史；桌面端不加载任何第三方页面。

## 快速开始

```bash
git clone https://github.com/SleepyOranges/jobpick.git
cd jobpick/app
npm install                      # 首次安装（含 Electron 二进制）
npm run dev                      # 开发态，改渲染层热更新
npm run build && npm start       # 跑构建产物
npm test                         # 98 个用例：薪资归一 / evidence 校验 / 契约 / 管线 / 分点 / 模型重试 / HR 综合评定 / 简历文档解析 / CSV / 主进程启动
npm run typecheck                # 主进程与渲染层两套 tsconfig 各查一遍
```

扩展侧两条测试（在仓库根目录跑，均无第三方依赖）：

```bash
node ext/test/boot.test.mjs      # 9 例：可选 API 缺失时 service worker 顶层不许抛错
node ext/test/edge-smoke.mjs     # 起临时 Edge/Chrome 装 ext/，验 SW 求值 + onClicked + menuBuilt
```

装扩展：`chrome://extensions` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选 `ext/` 目录。

配对：桌面端 → 设置 → 复制「配对 Token」→ 扩展选项页粘贴 → 点「测试连接」，显示 `服务正常` 即可。

之后：任意招聘页点工具栏图标 = 抓取到「未归类」；右键图标 = `抓取到 ▸ 某个目录`。
没配模型也能用——页面里有 JSON-LD `JobPosting` 时走快路径直接结构化；没有就走模型（设置页填 Base URL / Key / 模型名，兼容 OpenAI 格式，可指向本地 Ollama）。

### 简历匹配度

1. 设置 → 「我的简历」：点「导入文件…」选 PDF / Word（.docx / .doc）/ TXT，或直接把文件拖进文本框。解析出来的是纯文本，可以继续手改；扫描件（图片版 PDF）没有 OCR，读不出字会明确告诉你，换一份可选中文字的版本即可。
2. 列表「匹配」列：点某行的「算匹配」算一条；勾选多条后在底部批量条点「算匹配度」批量算。
3. 结果按**招聘 HR 初筛的口径**给综合评定，而不是技术栈逐项打勾：
   - 综合分与结论等级（强烈推荐 / 推荐 / 待定 / 不建议）；
   - 硬性条件逐条核对（学历、届别、到岗时间、城市…：满足 / 不符 / 简历未写）；
   - 五维评分（硬性门槛 25 / 经历相关性 30 / 成果与量化 20 / 竞争力 15 / 简历质量与动机 10）；
   - 一段 HR 评语，亮点、短板、风险，以及按「必须改 / 建议改 / 加分项」分级的修改建议（示例可一键复制）。
4. 排序选「按匹配度」即可按分数看差距；导出 CSV 会带上匹配等级、HR 评语与建议。

每次计算会把你填的简历与这条岗位的字段一起发给你配置的模型服务，按条计费；简历改了之后旧结果会标「基于旧简历」，重算即可。文档解析只在本机做，原始文件不会被保存，也不会上传。

### Windows 启动脚本（可选）

平常在普通目录里 `npm run dev` 或 `npm run build && npm start` 就够了。
如果 Electron 一启动就崩、窗口始终不出现（例如文件带 Windows「低完整性级别」标记：
`icacls` 里能看到 `Mandatory Label\Low Mandatory Level`，从这种文件启动的 `electron.exe` 会继承该级别），
可以双击仓库根目录的 [启动.cmd](启动.cmd)。它会把运行时同步到 `%LOCALAPPDATA%\jobpick`（普通目录）再启动：

```bat
:: 改了代码之后先构建
cd app && npm run build
:: 然后双击 启动.cmd，或在 cmd 里
.\启动.cmd
```

脚本会在缺少构建产物时自动 `npm run build`；`node_modules` 仍要先 `npm install`。

## 目录结构

```
app/
├── src/main/       index / server / queue / llm / match / resume / resume-file / process / store / settings / export / ipc
├── src/preload/    contextBridge 白名单
├── src/renderer/   index.html / main.ts / list.ts / detail.ts / match.ts / settings.ts / pending.ts / fields.ts / style.css
├── lib/            schema（zod）/ match（匹配度）/ points（要点拆分）/ extract（JSON-LD）/ verify / salary / dedupe / ipc 类型
└── test/           salary / verify / contract / process / export / match / resume-file（含 PDF+Word fixture）/ llm / points / schema / bootstrap
ext/
├── manifest.json   key 固定，扩展 ID = ihkidmoobnfencnoikajjegekcioelig
├── sw.js           注入 → 打包 Capture → outbox → flush，角标五态
├── collect.js      注入页面的采集函数（自包含，可 executeScript）
├── outbox.js       断网排队、按索引重建、alarms 每分钟重试
├── menu.js         右键「抓取到 ▸ 目录」，onShown 动态重建
├── options.html/js/options.css
├── test/           boot.test.mjs（SW 顶层健壮性）/ edge-smoke.mjs（真浏览器冒烟）
└── vendor/readability.js   Readability 0.5.0 原版单文件
```

## 改代码前要知道的几条

- **正文只存 `captures.jsonl`**，`jobs.json` 只有结构化结论，记录靠 `captureId` 关联。正文写进 `jobs.json` 会让每次改状态都全量重写十几 MB。
- **匹配度只存结论**（`record.match`：分数、维度、建议），每次计算覆盖这一条；简历单独存 `resume.json`，结果里的 `resumeHash` 用来判断「是不是基于旧简历算的」。算匹配度要调模型，按条计费，所以不自动跑。
- **简历文档在渲染进程之外解析**：`pdfjs-dist`（PDF）与 `word-extractor`（.docx / .doc）由 `externalizeDepsPlugin` 保持外部依赖，运行时从 `node_modules` 加载。`启动.cmd` 会把这些包同步到暂存目录——新增依赖时记得把包名加进那个 `for %%p in (...)` 列表，否则 Electron 里起不来而 `npm test` 照样绿。
- **扫描件不解**：没有 OCR。PDF 抽不到字会直接报「多半是扫描件」，别去猜内容。
- **目录单层**，一个记录只属一个目录（`collectionId` 单值），「未归类」就是 `null`，删目录只把记录退回未归类。状态词表全局一套。
- **本地服务**固定绑 `127.0.0.1`，校验「Origin 是 `chrome-extension://` + `X-Auth-Token` 等于设置里的 Token」，缺一即 401；报文上限 2MB，单 IP 每分钟 60 次。
- **落盘**走 500 ms 合并写 + 临时文件 rename，退出前 `flushSync()`；`jobs.json` 解析失败会改名备份并尝试读 `.tmp`，不清空。
- **渲染层不拼 `innerHTML`**，页面文本一律 `textContent`；API Key 走 `safeStorage` 存 `secrets.bin`，不进 `settings.json`。
- **`ext/sw.js` 顶层不能抛错**：先注册 `chrome.action.onClicked`，其余注册（尤其右键菜单）
  一律 try/catch 或存在性判断。Edge 没有 `chrome.contextMenus.onShown`，曾经因此让整份
  service worker 求值失败——点工具栏图标**一点反应都没有**，角标都不动。

## 数据位置

```
%APPDATA%/岗位拾取/
├── jobs.json        记录与目录（轻量，不含正文；匹配度结论在里面）
├── captures.jsonl   原始捕获，只追加，按保留天数清理（默认 180 天）
├── resume.json      简历正文（纯文本，只在本机）+ 来源文件信息
├── settings.json    端口 / Token / 模型 / 保留天数
├── secrets.bin      safeStorage 加密的 API Key
└── errors.log
```

设置页可一键打开这个文件夹。

## 已知限制

- 还没接 `electron-builder` 打包，也没有备份 zip；先按上面的命令跑。
- `jobs.json` 全量加载，超过 5000 条或 30 MB 要换 SQLite（设置页会按 `stats` 提示）。
- 简历只认 PDF / Word / TXT 的可选中文字版本：扫描件、图片版 PDF、加密 PDF 都读不出内容（没有 OCR，也不打算做——识别错的简历比没有更糟）。
- `启动.cmd` 首次会把 `pdfjs-dist`（36 MB）连同 Electron 一起铺到 `%LOCALAPPDATA%\jobpick`，慢几秒是正常的。
- 扩展 ID 由 `ext/manifest.json` 的 `key` 决定，固定为 `ihkidmoobnfencnoikajjegekcioelig`；`ext/dev-key.pem` 是对应的本地开发私钥，已在 `.gitignore` 里，不要提交或分发。
