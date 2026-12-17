# 采集器自检记录

环境：Windows，Node v24.19.0（语法检查、`chrome` 桩测试），另外能起临时 profile 的
Edge 157.0.4341.46 做真浏览器验证（见 §8）。
下面只写**实际跑过**的结果；没跑过的在第 7 节单独列出，不冒充验证。

## 1. 文件清单（`ext/`，字节数 / 编码）

| 文件 | 字节 | UTF-8 无 BOM |
|---|---|---|
| `manifest.json` | 858 | 是 |
| `sw.js` | 8541 | 是 |
| `collect.js` | 8029 | 是 |
| `outbox.js` | 5663 | 是 |
| `menu.js` | 6279 | 是 |
| `config.js` | 2383 | 是 |
| `badge.js` | 1947 | 是 |
| `options.html` | 9358 | 是 |
| `options.css` | 16630 | 是 |
| `options.js` | 18036 | 是 |
| `README.md` | 6756 | 是 |
| `selftest.md` | 本文件 | 是 |
| `vendor/readability.js` | 84033 | 是（Mozilla Readability 0.5.0 原版，未改动） |
| `dev-key.pem` | 1704 | 是（本地开发私钥，见 README 警告） |

（`vendor/.gitkeep` 是仓库原有文件，未动。）

## 2. 语法检查

```
node --check ext\sw.js                 OK
node --check ext\collect.js            OK
node --check ext\outbox.js             OK
node --check ext\menu.js               OK
node --check ext\config.js             OK
node --check ext\badge.js              OK
node --check ext\options.js            OK
node --check ext\vendor\readability.js OK
```

`node --check` 在 Node 24 上对带 `import`/`export` 的 `.js` 走 ESM 检测，8 个文件全部通过。
（临时复制成 `.mjs` 再 `--check` 的另一条路径因沙箱限制 `child_process` 捕获管道失败，
未采用；直接 `node --check <file>` 已足够。）

`manifest.json` 用 `JSON.parse` 验证通过（见下）。

## 3. manifest 字段（逐条比对 §5.1）

```
manifest_version / name / version : 3 / 岗位拾取 · 采集器 / 1.0.0
permissions 严格等于 ["activeTab","scripting","storage","alarms","contextMenus"] : true
host_permissions 严格等于 ["http://127.0.0.1/*","http://localhost/*"]            : true
background        : {"service_worker":"sw.js","type":"module"}
action            : {"default_title":"抓取当前页岗位"}，无 default_popup          : true
options_ui        : {"page":"options.html","open_in_tab":true}
key               : base64 长度 392，解码后 DER SPKI 294 字节（RSA-2048）
```

## 4. `key` → 扩展 ID

用 `sha256(DER SPKI)` 前 16 字节按 `0-f → a-p` 映射复算，并校验 `dev-key.pem` 里的私钥
能导出同一把公钥：

```
由 key 复算的扩展 ID          : ihkidmoobnfencnoikajjegekcioelig（32 位）
dev-key.pem 与 manifest.key 匹配 : true
```

## 5. stub 冒烟测试（临时脚本，跑完已删除）

没有浏览器，所以用 stub 掉 `chrome.*` / `fetch` / 极简 DOM 的方式跑关键逻辑。
**这些是逻辑级验证，不等于真实浏览器行为**（真实环境见第 7 节）。

### 5.1 `collect.js`（stub DOM）— 8/8 通过

- `jsonLd`：跳过坏 JSON，展开 `@graph` 取到首个 `JobPosting`
- `rawText`：`\u00a0` → 空格、行内多空格压一个、连续空行压成一个空行；超长截断到
  200000 且 `truncated === true`
- `attachments`：只留 `.xlsx/.pdf/.docx/.zip`，相对链接绝对化，去重，最多 20 条，
  `javascript:` 与 `ftp:` 被剔除
- `meta`：读 `og:title` / `description` / `og:site_name`（缺失字段为空字符串）
- `Readability` 可用时优先用其 `textContent`
- `Readability` 抛错时退化到 `document.body.innerText`
- 返回值字段齐全（`url/pageTitle/sourceName/rawText/truncated/jsonLd/meta/attachments`）
  且通过 `structuredClone`
- 120KB 的 `jsonLd` 被精简到 ≤100KB 且仍保留 `@type: JobPosting`

### 5.2 `outbox.js` + `config.js`（stub storage/alarms/fetch）— 12/12 通过

- `normalizeServer` 只接受 `http://127.0.0.1:<port>` / `http://localhost:<port>` /
  `http://[::1]:<port>`；`https://`、`0.0.0.0`、外网域名一律回退默认地址；Token 去空格
- `enqueue` 入队并在 outbox 非空时创建 `flush` alarm
- `202` → 出队、outbox 空后清除 alarm、请求地址为 `<server>/api/captures` 且带 `X-Auth-Token`
- `400` / `413` → 出队 + 写 `errors`（含状态码与响应体）
- `401` → 两条队列只发出 1 次请求、两条都保留、`pairingNeeded` 置 true
- `429` → 全部保留且顺序不变，只发出 1 次请求
- `5xx` → 保留并中断，`detail` 以状态码开头
- 网络错误（fetch 抛 `TypeError`）→ 保留、`networkFailed` 置 true
- 混合（第 1 条 202、第 2 条 429）→ 只剩 `c2`、`c3`，顺序不变
- `clearOutbox` → 清空并清 alarm
- 并发 `flush()` → 复用同一个 promise，只发 1 次请求

### 5.3 `menu.js`（stub `chrome.contextMenus`）— 7/7 通过

- `bootstrapMenus` 从缓存建菜单并写 `menuBuilt`
- 首次 `onShown` 拉到目录 → `removeAll` 1 次 + `refresh()` 1 次，`menuKey` 记为
  `c-1:前端开发|c-2:架构方向`
- 5 秒内再次 `onShown` → **不发网络请求**、不重建
- 目录改名后 `onShown` → 重建（只比 `id:name` 串）
- `menuIds` 不含 `cap-root`（不是图标右键）→ 完全不动作
- 桌面端未启动（`fetch` 抛错）→ 用缓存且不重建、不抛错
- `onClicked`：`cap:none` → `collectionId: null`；`cap:c-1` → `'c-1'`

### 5.4 `sw.js` 主链路（stub 全量 `chrome.*` + `fetch`）— 6/6 通过

- 点击图标：角标序列 `…` → `✓`；请求体满足契约（`contractVersion: 1`、
  `collectionId: null`、`client.name: "jobpick-ext"`、`client.version` 取自 manifest、
  `id` 是 v4 UUID、`rawText ≤ 200000`、`attachments` 里的非 http(s) 与非字符串被剔除、
  `meta` 值截断到 1000）；`202` 后 outbox 清空
- 正文与 `jsonLd` 都为空 → 角标 `!`，不发请求、不入队
- 注入抛错 → 角标 `!`，`setTitle` 含「注入失败」
- 服务端 401 → 角标 `!`，`setTitle` 含「配对」，采集留在 outbox，`pairingNeeded` 置 true
- 桌面端未启动（fetch 抛错）→ 角标显示 `1`，`setTitle` 含「1 条已排队」
- `chrome://` 页面 → 角标 `!`，`setTitle` 含「内部页面」

## 6. 静态一致性检查

```
options.js 引用的 29 个 id 在 options.html 中全部存在（且无多余 id）
options.html 引用的静态资源 options.css / options.js 均存在
7 个模块的 import 说明符全部能解析到文件
自写代码里没有 innerHTML / insertAdjacentHTML / eval / new Function / document.write
（vendor/readability.js 内部有 innerHTML，是库自身在游离 DOM 上的行为，见第 7 节）
7 个 js 文件均无行尾分号、无 Tab 缩进（2 空格）
```

## 7. 没有验证的部分（无浏览器环境，只审阅了代码路径）

> §8 之后：第 1、2、5 条已在真实 Edge 上跑过，见 §8；第 3、4、6 条仍未实测。

1. **`chrome.scripting.executeScript` 真实注入**
   包含两件事：注入 `vendor/readability.js` 后，`function Readability(doc, options)` 是否会
   在 ISOLATED world 的全局上可见；以及 `async` 的 `collectFromPage` 返回 promise 时
   Chrome 是否按 resolve 值回填 `injection.result`。代码路径：`sw.js` 先 `files` 后 `func`，
   `collect.js` 里用 `globalThis.Readability` 取并判断 `typeof === 'function'`，
   取不到就退化到 `innerText`，所以最坏情况是拿不到 Readability 的精简正文，不会抛错。
   **未经真实页面验证。**
2. **角标与 `setTitle` 的真实渲染**
   `…`/`✓`/数字/`!` 四态、`✓` 3 秒后清除（`badge.js` 的 `setTimeout`）都只在 stub 里验过
   调用序列，没有在浏览器工具栏上看过实际显示，也没验证过 SW 在 3 秒内被回收时
   `setTimeout` 是否来得及清除（若来不及，角标会停在下一次事件改写前）。
3. **右键菜单的真实生命周期**
   `onShown` 在图标右键时的 `menuIds` 内容、`removeAll` 在 `onShown` 里是否真的不闪、
   `chrome.contextMenus.refresh()` 在目标浏览器版本上是否存在（代码里已用
   `typeof === 'function'` 保护），以及 `contexts: ['action']` 子菜单在 Chrome/Edge 的
   实际外观——都只按 §5.7 的写法实现，**没有在浏览器里点过**。
4. **MV3 service worker 休眠/唤醒**
   `onStartup`/`onInstalled`/alarms 补传与 `menuBuilt` 持久化标记的逻辑经代码审阅，
   没有在真实 SW 生命周期里跑过（例如 SW 被回收后 `lastKey` 丢失、重新从 storage 恢复
   这条路径只做了 stub 验证）。
5. **与桌面端的端到端联调**
   `app/` 目前没有可运行实现，`/api/health`、`/api/collections`、`/api/captures` 的
   CORS（含 `Access-Control-Allow-Private-Network`）与 Origin 白名单没有实测。
6. **选项页视觉**
   `options.html`/`options.css` 复用设计稿的色板、字号与组件外观，但**没有在浏览器里
   打开看过**，1060px 断点的双栏→单栏也没有实测。

## 8. 真实 Edge 实测（2026-11-12，修「点图标没反应」时补的）

方法：`--user-data-dir=<临时目录> --load-extension=ext --headless=new --remote-debugging-port=<随机>`
起一个**独立**的 Edge（不动用户正在用的那个），用 CDP `Target.setAutoAttach
(waitForDebuggerOnStart)` 抓 service worker 启动瞬间的异常，再读
`chrome://serviceworker-internals`、扩展的 `Secure Preferences` 与 `Local Extension Settings`
对照浏览器自己的记账。脚本固化成了 `test/edge-smoke.mjs`，可复跑。

### 8.1 发现的真实故障（已修）

```
TypeError: Cannot read properties of undefined (reading 'addListener')
    at installMenu (menu.js:173:31)
    at sw.js:272:1
```

- Edge 157 **没有** `chrome.contextMenus.onShown`（Chromium 独有）。旧代码在 `sw.js` 顶层
  调 `installMenu()`，里面对 `onShown` 直接 `addListener` → 整份 SW 求值失败。
- `chrome.action.onClicked` 的注册排在 `installMenu()` **后面**，于是从未注册：点工具栏图标
  毫无反应，角标都不动，`chrome.storage.local` 一次都没被写、右键菜单也没建。
- 浏览器侧证据（出问题的那个 profile）：`serviceworkerevents: []`、没有
  `Local Extension Settings/<id>`（目录只有 0 字节的 `000003.log`）、`Extension State` 里
  没有 `<id>.context_menus`。修复后同样的 profile 结构里
  `serviceworkerevents: ["action.onClicked","alarms.onAlarm","contextMenus.onClicked","runtime.onInstalled","runtime.onStartup"]`，
  存储里出现 `menuBuilt` / `menuKey` / `fetchedAt`。

### 8.2 修复后实测通过的部分

| 项 | 结果 |
|---|---|
| `sw.js` 顶层求值 | 不抛错（`test/boot.test.mjs` 9/9、`test/edge-smoke.mjs` 全 PASS） |
| `chrome.action.onClicked` | `hasListeners() === true` |
| `bootstrapMenus` | 建菜单无报错，`menuBuilt` 落盘；Edge 下每次 SW 启动按最新目录对齐 |
| `chrome.scripting.executeScript` 真实注入 | 注入 `vendor/readability.js` 后 `typeof Readability === "function"`；`collectFromPage()` 的 promise 按 resolve 值回填 `injection.result` |
| 京东校招详情页（`campus.jd.com/#/details?id=4856`） | 取到 898 字正文（岗位名 + 工作内容），该页无 `JobPosting` JSON-LD、无 og/meta，`attachments` 0 |
| 角标 | `getBadgeText() === "✓"`、`getTitle() === "岗位拾取 · 采集器 — 已送达 1 条，正在结构化"` |
| 与桌面端联调 | 用桌面端设置里的 Token，`capture()` 49 ms 内 `202` 送达，桌面端 `captures.jsonl` 落盘 2630 B，outbox 清空、`errors` 为空 |

> 采集动作不是靠手点图标触发的（headless 没有工具栏）：测试副本里把 `capture` 挂到
> `globalThis` 后由 CDP 调用，走的是 `onClicked` 回调里同一个函数。

### 8.3 仍未实测

- 真实手点工具栏图标（headless 做不到；`onClicked` 是否注册由 `hasListeners()` 保证）。
- 右键菜单在 Edge 的实际外观与 `contexts: ['action']` 的渲染（只确认 `create` 没报错）。
- 角标 `✓` 是否在 3 秒后真的被清除（`setTimeout` 与 SW 回收的竞态）。
- 选项页的视觉与 1060px 断点。

## 9. 标题栏整块丢失的修复（2026-11-26，网易社招那条）

现象：`hr.163.com/job-detail.html?id=79845` 抓下来只有正文，岗位名、城市、发布时间、
招聘人数、学历全空。`jobs.json` 里那条的 `title/city/publishDate/education/headcount`
都是 `null`，`notes` 还写着「页面未给出具体岗位名称…」——其实页面上全都有。

在真实页面上量出来的原因：

```
document.title   职位详情 | 网易社会招聘      ← 标题里没有岗位名
h1 ~ h3          0 个                        ← 标题块 1 直接跳过
「职位描述」小节之前、class/id 带 title/name 的候选：
  span.title        招贤纳士                          16px，与正文不同容器
  p.posi-name       大数据-测试实习生                  32px  ← 岗位名在这里
  p.posi-sc-name    实习 | 杭州市 | 2026-11-10 更新    16px
  p.l-title         所属产品 / 职位类别 / 招聘人数 / 学历 / 工作年限   14px ×5
```

旧规则取「离小节最近」的一个，正好命中信息栏最后那格 `p.l-title 工作年限`，
于是补回来的标题块是 `工作年限` + `0-3年` + `微信扫码分享该职位`，
岗位名、城市、日期、人数、学历全被挤掉。

修法（`collect.js` 的标题块 2）：候选先按「与小节共享的容器有多贴近正文」排（`anchor`
往上走到共同祖先的层数），同一层再比字号，都打平才按原来的「DOM 里更靠后」取。

- 网易：候选都是 3 层（站点的 `招贤纳士` 是 7 层），比字号 → 32px 的 `p.posi-name` 胜出。
- 只按字号排会回归：海康 campus 的 `校园招聘` 是 36px 但在更外层（5 层），
  岗位名 `div.content-right-title` 只有 14px 但在 3 层——层数优先才挑得对。

### 9.1 实测（真实页面 + `collect.js` 原函数 + `vendor/readability.js`）

| 页面 | 结果 |
|---|---|
| `hr.163.com/job-detail.html?id=79845` | rawText 669 字，头部依次是岗位名、`实习 · 杭州市 · 2026-11-10 更新`、所属产品 网易智企、职位类别 技术、招聘人数 2、学历 本科、工作年限 0-3年，正文完整；采集耗时 14 ms |
| `campushr.hikvision.com/JobDetails.html?id=8e3e…` | 标题块与修复前同一条（`【2027超新星实习生招聘】测试工程师` + 工作性质/薪资/人数/职位类型/工作地点），rawText 645 字 |
| `tuniu.zhiye.com/intern/detail?jobAdId=830f…` | 标题块不变（岗位名 + 实习生招聘 + 实习 + 江苏省·南京市 + 2026-06-04 发布） |
| `job.xiaohongshu.com/campus/intern/position/21987` | 走标题块 1（页面有 h1），本节改动不参与 |

> 验证环境：本机沙箱里起不了带 `--remote-debugging-port` 的浏览器（Edge 5 秒后仍没有
> `DevToolsActivePort`、Chrome 进程直接退出），所以 `test/edge-smoke.mjs` 在这里跑不了；
> 上表是用 Playwright 拉起的真实 Chromium 打开这四个页面、注入 `collect.js` 原函数跑出来的。
> 采集器本身在浏览器里仍是走 `chrome.scripting.executeScript`，这段没有改动。
