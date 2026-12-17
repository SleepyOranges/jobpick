# 岗位拾取 · 采集器（Chrome / Edge 扩展）

Manifest V3、零依赖、无构建步骤、原生 ESM。点一下工具栏图标就把当前页面的岗位正文
交给本机的「岗位拾取」桌面端；桌面端没开就先存在本地，每分钟自动补传。

## 1. 三步安装与配对

1. **加载扩展**：Chrome 打开 `chrome://extensions`（Edge 是 `edge://extensions`）→
   打开右上角「开发者模式」→「加载已解压的扩展程序」→ 选中本仓库的 `ext/` 目录。
   首次安装时一般会自动弹出选项页；没弹就点该扩展的「详情」→「扩展程序选项」，
   或直接访问 `chrome-extension://ihkidmoobnfencnoikajjegekcioelig/options.html`。
2. **复制 Token**：在桌面端「设置 → 采集与配对」里点 Token 右边的复制。
3. **粘贴并测试**：回到扩展选项页，地址保持默认 `http://127.0.0.1:17890`，
   把 Token 粘进「配对 Token」，点「测试连接」。显示「连接正常」后，
   去任意招聘详情页点工具栏图标即可抓取（角标闪 ✓）。

配对失败先看这三点：桌面端是否已启动、端口是否与选项页地址一致、Token 是否复制完整。
返回 401 就是 Origin 白名单或 Token 对不上（见下面「扩展 ID」）。

**点工具栏图标完全没反应**（角标都不动）先看两处：
`edge://extensions` 那张卡片有没有红色「错误」，以及卡片里「service worker」能不能点开。
MV3 里 `sw.js` 只要在**顶层抛一次错**，`chrome.action.onClicked` 就不会注册，点图标
就是毫无反应——而且浏览器不会重建这个失败的注册，看起来像「装了但没接上」。
确认方法：选项页里如果「待发送队列」永远是 0 条、扩展本地存储里连 `menuBuilt` 都没有，
说明 service worker 从来没跑起来过。处理办法：点卡片上的「重新加载」。

## 1.1 跑扩展的测试

```bash
node ext/test/boot.test.mjs        # 纯 Node + chrome 桩，9 例，无需浏览器
node ext/test/edge-smoke.mjs       # 真起一个临时 Edge/Chrome（headless），装本目录，
                                   # 断言 SW 能求值、onClicked 已注册、menuBuilt 落盘
```

`edge-smoke.mjs` 是唯一能发现「浏览器少个 API」的测试：Node 里的桩永远不知道
Edge 到底有没有 `chrome.contextMenus.onShown`。

## 2. 扩展 ID 与 `key`

`manifest.json` 里的 `key` 是**固定的 RSA-2048 公钥（base64 的 DER SPKI）**。
Chrome / Edge 用它的 SHA-256 前 16 字节算出扩展 ID，规则是把每个十六进制半字节
`0-f` 映射成字母 `a-p`。因为 `key` 固定，所以**重装、换机器、换 Chrome 与 Edge，
扩展 ID 都不变**，桌面端的 Origin 白名单才能稳定命中：

```
chrome-extension://ihkidmoobnfencnoikajjegekcioelig
```

自己复算扩展 ID（在 `ext/` 目录里执行，只读 `manifest.json`）：

```bash
node -e "const c=require('crypto'),fs=require('fs'),m=JSON.parse(fs.readFileSync('manifest.json','utf8')),h=c.createHash('sha256').update(Buffer.from(m.key,'base64')).digest().subarray(0,16);console.log([...h].map(b=>b.toString(16).padStart(2,'0')).join('').split('').map(x=>String.fromCharCode(parseInt(x,16)+97)).join(''))"
# 输出：ihkidmoobnfencnoikajjegekcioelig
```

当前这把 `key` 对应的公钥指纹：

```
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA16Kk...（见 manifest.json）
```

### `dev-key.pem` 警告

`ext/dev-key.pem` 是上面那把公钥的**私钥**，仅用于本地开发时自签 CRX / 验证 key 与
扩展 ID 的对应关系。**不要提交、不要分发、不要拿它做正式发布签名。**
仓库里已经有它，说明这把 key 只是开发用的占位身份；真要发布请自己生成一对新密钥，
把公钥写进 `manifest.json` 的 `key`，私钥留在本机不入库（并同步更新桌面端的
`ORIGIN_ALLOWLIST`，因为扩展 ID 会跟着变）。

本仓库根目录的 `.gitignore` 没有忽略这个文件（`ext/` 的忽略规则不在本次改动范围内），
所以提交前请自行确认不要把它带进版本库。

## 3. 文件

| 文件 | 作用 |
|---|---|
| `manifest.json` | MV3 声明；`permissions` 只有 `activeTab, scripting, storage, alarms, contextMenus`，`host_permissions` 只有 `http://127.0.0.1/*`、`http://localhost/*` |
| `sw.js` | service worker：`action.onClicked` → 注入 → 打包 Capture → 写 outbox → flush；生命周期事件与 alarms 补传；角标 |
| `collect.js` | 注入页面的 `collectFromPage()`：展开折叠内容 → 等 300ms → JSON-LD → Readability 正文 → normalize → meta → 附件 |
| `vendor/readability.js` | Mozilla Readability **0.5.0** 原版单文件（Apache-2.0，取自 `@mozilla/readability@0.5.0`），未做改动 |
| `outbox.js` | `chrome.storage.local.outbox` 的入队 / 按索引重建 / flush / alarms / 错误记录 |
| `menu.js` | 右键「抓取到 ▸ 目录」子菜单：有 `onShown` 时在弹出前同步目录、只在 `id:name` 串变化时重建；没有 `onShown`（Edge）时在 SW 启动时对齐 |
| `config.js` | 读写 `server` / `token`，只接受本机 http 地址；运行状态标记 |
| `badge.js` | 角标五态与 `setTitle` 详情（SW 与选项页共用） |
| `options.html` / `options.css` / `options.js` | 选项页：地址、Token、测试连接、待发队列、权限自检、扩展 ID、三步配对 |
| `test/boot.test.mjs` | 纯 Node 回归测试（`chrome` 桩）：`onShown` / `contextMenus` 缺失时 SW 顶层不许抛错 |
| `test/edge-smoke.mjs` | 真浏览器冒烟：临时 Edge/Chrome 装本目录，断言 SW 求值、`onClicked` 注册、`menuBuilt` 落盘 |
| `selftest.md` | 实际做过的验证清单（含没能验证的部分） |

## 4. 实现要点

- **没有 popup**：左键即抓，固定落「未归类」；要指定目录用图标右键菜单
  「抓取到 ▸ 目录」。不记忆上次选择。
- **正文**：`collectFromPage()` 先点开「展开全文 / 更多」类元素再等 300ms，
  然后用 `cloneNode` 的副本喂给 Readability（不动活页面），失败或不足 200 字符时退化到
  `document.body.innerText`。Readability 只留一个内容区，招聘详情页常把「工作职责 / 任职资格」
  做成两个兄弟块，它只挑中其中一个，而抽出来的那半页往往超过 200 字符、走不到兜底
  （途牛那条只存了 236 字符的任职资格，工作职责整段丢失）。所以再加一道判断：整页正文里
  出现了 `JOB_SECTIONS` 里的小节标题、而 Readability 的文本里没有它，就改用整页正文。
  结果 `normalize` 后截断到 200,000 字符，`truncated` 如实上报。
- **标题块与页脚**：Readability 还会把「岗位名 + 信息栏」整块当边栏切掉（海康那条只剩职责/
  要求，岗位名、城市、招聘人数、学历、发布时间全丢），公司名则只写在页脚版权行里。这两块
  用 `findFrame()` 补回，候选按两条规则排：① 能对上 `document.title` 的 `h1~h3` 及其父容器
  （≤300 字；父容器里挂着 3 个以上链接的判为导航跳过——「校园招聘详情」这种站点标题会误命中）；
  ② 岗位名压根不是 heading 的站点（海康 campus 用 `div.content-right-title`）退一步：在小节标题
  之前、class/id 带 `title`/`name` 的短文本里取离小节最近的那个，再切出「它 → 小节」之间那段
  （正好是岗位名 + 工作性质/薪资/人数/类型/工作地点）。页脚取 class 含 `footer`/`copyright`
  且带 `©`/版权/ICP 字样的一行（弹层的 `el-dialog__footer` 因此不会混进来）。已经在正文里的
  不重复追加，比较时抹掉空白——同一个导航块在 `innerText` 里多几个空格，直接 `includes` 会判成新内容。
- **JSON-LD**：遍历 `script[type="application/ld+json"]`，`JSON.parse` 容错，展开
  `@graph` / 数组取首个 `@type === "JobPosting"`；序列化超 100KB 先精简再不行就丢弃，
  免得发一个必被 400 的包。
- **outbox**：`202` 出队；`400/413` 出队并记错误；`401` 保留并置「需重新配对」后中断；
  `429/5xx/网络错误` 保留剩余全部并按原顺序中断，`chrome.alarms` 每分钟重试。
  角度说明：出错即中断，成功即移除，收尾时按索引重建数组。
- **角标**：`…` 采集中、`✓` 已送达（3 秒后清除）、数字 = 待发条数、`!` 需处理；
  角标文本同时写进 `chrome.action.setTitle`。
- **右键菜单**：`onShown` 里 `syncCollections()`（5 秒缓存），只有 `id:name` 串变化才
  `removeAll` 重建，其余时候只 `refresh()`；桌面端未连时用
  `chrome.storage.local.collections` 缓存，从未连过则只有「未归类」。
  `onShown` 是**可选 API**（Edge 目前没有），所以 `menu.js` 全部做了存在性判断，
  缺它时改成「SW 启动时对齐一次目录」。
- **SW 顶层不许抛错**：`sw.js` 顶层先挂 `action.onClicked`，其余注册（尤其是右键菜单）
  全部包在 try/catch 或存在性判断里。顶层抛一次错 = 整份 SW 求值失败 = 点图标毫无反应，
  这是修过一次的真实故障（Edge 没有 `contextMenus.onShown`）。
- **安全**：所有 `fetch` 都只打 `http://127.0.0.1:<port>` / `http://localhost:<port>`
  （`config.js` 里再校验一次，选项页填外网地址会被回退到默认）；页面数据视为不可信，
  只做截断与纯数据整形，不 `eval`、不 `innerHTML`；选项页全部用 `createElement` +
  `textContent` 渲染。

## 5. 已知限制

- 没有配置 `icons` / `default_icon`：规格 §5.1 的 manifest 字段里没有图标，所以工具栏上
  显示的是浏览器默认的扩展图标。需要的话把 `design/assets/icon.svg` 导出成
  16/32/48/128 的 PNG 再补 `icons` 字段即可。
- 采集只对 `http(s)://` 页面生效；`chrome://`、扩展页、PDF 阅读器会直接角标 `!`。
- Edge 没有 `chrome.contextMenus.onShown`：右键「抓取到 ▸ 目录」仍然能用，但目录内容
  只在每次 SW 启动时对齐一次（Chrome 里是弹出前实时对齐）。
- 桌面端（`app/`）不在本次交付范围，所以端到端联调还没跑过；扩展按 §3 的契约实现，
  `/api/health`、`/api/collections`、`/api/captures` 三个端点。
