# PDF 阅读与小说阅读 · 技术方案

> 状态：**待评审**（2026-11-28）
> 输入：Q1–Q8 已确认（并入现有相册模型 / 仅 txt / PDF 只看图 / 尽量守零依赖 / 接受内置第三方库 / 进度独立 / 按需优化 / 验收口径自定）
> 基线：server.js 3230 行、index.html 935 行、core.js 1729 行、gallery.js 1047 行、ui.js 1545 行、style.css 3966 行
> 硬约束：**现有功能零回归**

---

## 0. 结论先行

用**两个虚拟书库入口**（`::books` / `::pdfs`）挂在「全部」列表顶部，服务端只加 3 个接口（聚合扫描、原文件流、文档元信息），前端只加 1 个按需加载的阅读器模块。

- **TXT**：服务端做编码探测 + 字节级分章，前端按章节 Range 读取。**零第三方库**，`TextDecoder('gb18030')` 浏览器原生可用。
- **PDF**：**pdf.js**（Apache-2.0）以单文件形式内置到 `public/vendor/pdfjs/`，按需动态加载，不进首屏。Node 端仍零依赖、无构建。
- 对现有 6 个前端文件的总改动 **≤ 40 行**，全部是"新增分支 + 一行守卫"，不改任何现有逻辑路径。

**唯一的零依赖让步**：`public/` 增加约 1.4 MB 静态文件（gzip 后约 450 KB），且只在打开 PDF 时才下载。理由与收益见 §7。

---

## 1. 已确认需求 → 设计约束

| 编号 | 你的答复 | 落成的设计约束 |
|---|---|---|
| Q1 | 并入；「全部相册」改「全部」；txt 放一个文件夹置顶；PDF 类似 | 侧栏 tab 改名；`#tree` 根层顶部插入 2 个虚拟节点；不新建独立页面/路由 |
| Q2 | 小说只包括 txt | 文档白名单只有 `.txt`，不预留 epub/mobi 分支 |
| Q3 | PDF 只需要看图 | 不解析文本层、不做搜索/批注/选中；canvas 逐页渲染即可 |
| Q4 | 尽量守零依赖，破了要说原因和收益 | §7 单独一节交代让步项与收益 |
| Q5 | 接受第三方库内置到 `public/` | 允许 `public/vendor/`，禁止 npm 依赖、禁止构建步骤 |
| Q6 | 进度不用统一，单独处理 | 新增 `userdata.books` 命名空间，`history` 一行不动 |
| Q7 | 看情况优化 | §8 给预算与降级策略，不预先过度设计 |
| Q8 | 验收口径自定 | §10 给回归清单 + 灰度开关 |

---

## 2. 总体架构

```
                    ┌──────────────────────────────────────────┐
  侧栏「全部」       │  #tree 根层：                              │
                    │   📖 小说  (::books)   ← 虚拟节点，置顶    │
                    │   📄 PDF   (::pdfs)    ← 虚拟节点，置顶    │
                    │   ─────────────                          │
                    │   📁 真实子目录…（现有逻辑不动）            │
                    └──────────────┬───────────────────────────┘
                                   │ openDir('::books')
                                   ▼
                    ┌──────────────────────────────┐
                    │  gallery.js openDir 入口拦截   │  ← 唯一分支点
                    │  isVirtual(p) → renderDocGrid │
                    └──────────────┬───────────────┘
                                   │ 点击某本书
                                   ▼
        ┌──────────────────────────────────────────────────┐
        │  reader.js（按需加载，独立覆盖层 #reader）           │
        │   ├─ TxtRenderer：章节抽屉 + 正文流                │
        │   └─ PdfRenderer：pdf.js + canvas 虚拟滚动         │
        └──────────────────────────────────────────────────┘
                                   │
             ┌─────────────────────┴─────────────────────┐
             ▼                                           ▼
   GET /api/docs?kind=txt|pdf                 GET /file?p=REL  (Range)
   GET /api/doc/meta?p=REL                    POST /api/userdata {books}
```

**关键取舍**：阅读器不复用灯箱（`#lightbox`）。灯箱的状态机（`S.lbIndex` / `S.lbOpenIndex` / `dual` 双页 / 手势全绑在 `#lbStage`）与"文档阅读"语义差异大，复用会把回归风险引到现有最核心的浏览路径上。新增覆盖层则**完全不触碰** `gallery.js:709-941` 与 `ui.js:516-672`。

---

## 3. 服务端设计（server.js）

### 3.1 新增路由（追加在 if 链，位置建议 2262 之后，`/img` 分支下方）

| 路由 | 方法 | 作用 | 复用 |
|---|---|---|---|
| `/api/docs` | GET | 聚合扫描 root 下所有 `.txt` / `.pdf` | `resolveSafe`、`readdir` |
| `/file` | GET | 文档原文件流，支持 Range | `resolveSafe` + `sendFile`（841-890，已具备 Range/ETag/304） |
| `/api/doc/meta` | GET | 编码、分章表、大小 | 新增 `probeText` |

三条路由**互不影响**现有 40 个分支，且都不与既有路径同名（已核对路由清单）。

### 3.2 文档类型判定

现有 `IMG_EXT/VID_EXT/MEDIA_EXT`（52-54）与 `isImage/isVideo/isMedia`（400-408）**不改**。新增独立白名单：

```
DOC_EXT = { '.txt': 'txt', '.pdf': 'pdf' }
isDoc(abs) → 'txt' | 'pdf' | null
```

理由：`/api/list` 只回 `isMedia` 文件（668、717），文档不应污染图片列表——保持"相册里永远只有图和视频"这条既有语义。

### 3.3 `/api/docs` 聚合扫描

- 输入：`?kind=txt|pdf`（缺省返回两类计数）
- 行为：从 `ROOT` 递归，深度上限 8（对齐 `MAX_DEPTH=50`），文件上限 20000（对齐 `MAX_RECURSIVE_FILES=49`），只收集 `isDoc` 命中的文件
- 返回：`{ kind, root, total, truncated, items:[{n, p, s, t, dir}] }`
  - `p` 相对路径（与 `/api/list` 同语义，前端可直接用于 `/file?p=`）
  - `dir` 所在子目录名，用于分组显示
- 缓存：新增 `docCache`（独立于 `listCache`，避免互相 clear），键 `kind + root + rootMtimeMs`，TTL 5000 ms；`POST /api/config` 改 root 时一并 clear（复用 2173-2174 的清理位置）

> 为什么不复用 `listRecursive`（707-743）：它按 `isMedia` 过滤且不返回目录分组，改造它会动到现有递归浏览路径。

### 3.4 `/file` 原文件流

- `resolveSafe(p)`（418-428）→ `isDoc(abs)` 不命中则 403 → `stat` → `sendFile(req,res,abs,st)`
- 得到的能力：`Accept-Ranges: bytes`、206、`ETag`、304、HEAD（全部现成，841-890）
- `MIME` 表（56-78）追加两行：`.txt → text/plain; charset=utf-8`（实际编码由前端按 meta 覆盖）、`.pdf → application/pdf`
- **必须带版本参数**：URL 形如 `/file?p=X&v=<mtimeMs>`。原因见 §9-R4

### 3.5 `/api/doc/meta`（仅 txt 需要重活）

返回：

```json
{
  "p": "小说/某书.txt",
  "size": 1234567,
  "mtime": 1795840782467,
  "encoding": "gb18030",          // utf-8 | utf-16le | utf-16be | gb18030
  "bom": false,
  "chapters": [
    { "t": "第一章 起点", "o": 0, "l": 4211 },
    { "t": "第二章 ……", "o": 4211, "l": 3980 }
  ],
  "truncated": false               // 章节数超过 5000 时置 true
}
```

**编码探测顺序**（服务端读前 64 KB）：

1. BOM：`EF BB BF` → utf-8；`FF FE` → utf-16le；`FE FF` → utf-16be
2. 无 BOM：`new TextDecoder('utf-8', { fatal: true })` 试解前 64 KB，成功 → utf-8
3. 失败 → `gb18030`（Node 完整 ICU 内置，零依赖）
4. 记录 `bom` 标志，前端解码时按需 `slice` 掉 BOM 字节

**分章**（字节级，全文一次扫描）：

- 按 `\n` 切行，对每行做正则匹配（多行、逐行判定，避免超大正则回溯）：
  - 中文：`^\s{0,8}(第[零一二三四五六七八九十百千万两0-9]{1,12}[章节回卷部篇集话]|序章|楔子|尾声|后记|番外)`
  - 英文/数字：`^\s{0,8}(Chapter|CHAPTER)\s+[0-9IVXLC]{1,6}\b` 或 `^\s{0,4}[0-9]{1,4}[、.．]\s*\S`
- 记录每章起始**字节偏移** `o` 与字节长度 `l`（不是字符偏移——Range 按字节走，这样前端可以只取一章）
- 命中数为 0 或 1 时返回 `chapters: []`，前端退化为"整本单章 + 按滚动比例记进度"
- 上限 5000 章，超出置 `truncated: true`
- 缓存：`metaCache`，键 `abs + size + mtimeMs`，上限 200 条 LRU

### 3.6 进度存储

`userdata.json` 新增顶层 `books`，与 `favorites` / `history` / `staging` 平级：

```json
"books": {
  "小说/某书.txt": { "k": "txt", "c": 12, "r": 0.34, "t": 1795840782467 },
  "漫画/某本.pdf": { "k": "pdf", "page": 37, "total": 210, "t": 1795840782467 }
}
```

- `k` 类型、`c` 章节索引、`r` 章内滚动比例（0–1）；pdf 用 `page/total`
- 写入口：扩展 `POST /api/userdata`（2127）增加 `books` 分支，与 `history` 同样走 `scheduleUserDataWrite` 节流（325-328）
- 裁剪：每类型各留最近 200 条，按 `t` 排序
- `history` 的读写、裁剪（2136-2143）、`checkResumeBanner`（gallery.js:122）**一行不改**

---

## 4. 前端设计

### 4.1 虚拟路径常量

```
::books   → 小说
::pdfs    → PDF
```

选 `::` 前缀的理由：**Windows 文件名不允许 `:`**，因此不可能与真实目录重名；也不会被 `resolveSafe` 误解析成合法相对路径（即使误发请求也只会 403/404）。

### 4.2 侧栏置顶（core.js `renderTree` 1077-1122）

在 1097 `tree.innerHTML = ''` 之后、1101 `let dirs = d.dirs` 之前插入两个节点（约 12 行）：

- 节点样式复用 `.node` 类，加 `.node-book` 修饰类做置顶高亮
- 点击 → `openDir('::books')`
- 不受 `S.folderFilter`（1102-1105）影响：筛选时仍置顶显示
- 数据来自 `/api/docs` 的计数（可选，显示「37 本」）；接口失败时只显示名称，不阻塞树渲染

### 4.3 `openDir` 拦截（gallery.js:31-103）

在 36 行 `S.path = p` 之后、58 行 `syncURL` 之前插入：

```
if (isVirtualPath(p)) { renderDocGrid(p); return; }
```

- `syncURL('::books')` 走现有 query 参数 `?p=::books`，`URLSearchParams` 会自动编码 `:`，刷新/前进后退可恢复
- **不进入** 65 行的 `/api/list` 请求（否则会 404 并落到 `renderEmpty('error')`）
- 顺带处理 39-43 的 `#resumeBar` 隐藏（照抄现有写法，2 行）

`renderDocGrid` 放在 `reader.js` 里，通过全局函数暴露，`gallery.js` 只做一次 `typeof` 守卫调用，避免加载顺序耦合。

### 4.4 文档网格（书籍列表）

- 复用 `#empty` 容器与 `.folders` / `.fc` 卡片样式（gallery.js:531-591 的相册墙结构），避免新写一套 CSS
- 卡片内容：文件名（去扩展名）、所在目录、体积、进度徽章（`第 12 章 34%` / `37 / 210 页`）
- 点击 → `openReader(p)`
- 搜索：复用顶栏 `#q`，但写独立的 `S.docQ`，不改 `S.q`（`S.q` 被 `filtered()`、`openDir` 清空逻辑、移动端浮层共用，污染它风险高）

### 4.5 阅读器模块（新增 `public/js/reader.js` + `public/reader.css`）

按需加载，复用现有懒加载机制：`ui.js:765` 的 `PANEL_SCRIPTS` 增加一项 `reader: '/js/reader.js'`，通过 `loadPanelScript`（768）在首次进入书库时注入。**首屏 JS 体积零变化。**

结构：

```
reader.js
├─ openReader(p) / closeReader()
├─ TxtRenderer
│   ├─ loadMeta()      GET /api/doc/meta
│   ├─ loadChapter(i)  GET /file?p=&v=  + Range: bytes=o-(o+l-1)  → TextDecoder(encoding)
│   ├─ 章节抽屉（左侧滑出）、上一章/下一章
│   ├─ 字号 14–32px / 行距 1.4–2.2 / 三档背景（纸白、米黄、夜间）
│   └─ 进度：{ c, r }，滚动 300ms 防抖写 books
└─ PdfRenderer
    ├─ 动态 import vendor/pdfjs/pdf.min.mjs，worker 指向同目录 pdf.worker.min.mjs
    ├─ getDocument({ url:'/file?p=&v=', rangeChunkSize:262144, disableAutoFetch:true })
    ├─ 虚拟滚动：只保留可视页 ±2 的 canvas，其余 page.cleanup()
    ├─ 单页 / 双页（沿用 dualRtl 习惯，读 S.ui.dualRtl）
    ├─ 缩放 50–300%、适宽、适页
    └─ 进度：{ page, total }
```

**交互与快捷键**：`reader.js` 用 `capture` 阶段在 `window` 上监听 keydown，命中时 `stopPropagation()` 并处理，未命中直接放行。这样 `ui.js:1314 bindKeyboardShortcuts` **零改动**，也不会出现"按 ← 同时翻书和翻灯箱"。

**主题**：`reader.css` 只使用 `style.css:6-48` 的 CSS 变量（`--bg --fg --fg-dim --accent --line --radius-md --shadow-lg` 等），暗色自动跟随 `html[data-theme="dark"]`（50-77），不需要新增配色。

### 4.6 现有文件的改动清单（全部）

| # | 文件:行 | 改动 | 行数 |
|---|---|---|---|
| 1 | `index.html:166` | 「全部相册」→「全部」 | 1 |
| 2 | `core.js:42` `S` 对象 | 增加 `reader: null, docQ: ''` | 1 |
| 3 | `core.js:1097` 后 | `renderTree` 插入两个虚拟节点 | ~12 |
| 4 | `core.js:1213` | `noAlbum` 判定加上 `isVirtualPath(S.path)`，隐藏删除/旋转/自动滚动等按钮 | 1 |
| 5 | `gallery.js:36` 后 | 虚拟路径 early-return 到 `renderDocGrid` | ~6 |
| 6 | `ui.js:765` | `PANEL_SCRIPTS` 增加 `reader` | 1 |
| 7 | `server.js:56-78` | `MIME` 表加 `.txt` / `.pdf` | 2 |
| 8 | `server.js:2173` | 改 root 时 clear `docCache` / `metaCache` | 1 |

新增文件：`public/js/reader.js`、`public/reader.css`、`public/vendor/pdfjs/*`（3 个）、`server.js` 内新增函数约 180 行。

> 第 4 项不可省：进入 `::books` 时 `S.path` 非空，`updateHeader`（core.js:1213）会显示「删除此相册」按钮，误点会打到 `/api/album/delete`。虽然 `resolveSafe` 会拒绝非法路径，但按钮不该出现。

---

## 5. 数据契约汇总

| 接口 | 方向 | 形状 |
|---|---|---|
| `GET /api/docs?kind=txt` | 读 | `{kind, total, truncated, items:[{n,p,s,t,dir}]}` |
| `GET /api/doc/meta?p=` | 读 | `{p,size,mtime,encoding,bom,chapters:[{t,o,l}],truncated}` |
| `GET /file?p=&v=` | 读 | 字节流，支持 `Range`、`ETag`、`304` |
| `POST /api/userdata {books:{...}}` | 写 | `{ok:true}`，1200ms 节流落盘 |
| `GET /api/config` | 读 | 现有响应追加 `books` 字段（2127 对应读取处同步） |

---

## 6. 与现有功能的兼容矩阵

| 现有功能 | 是否受影响 | 处理方式 |
|---|---|---|
| 四视图（grid/two/single/dual） | 否 | 文档网格独立渲染，不写 `body` 的 `view-*` 类 |
| 灯箱 / 双页 / 旋转 / 幻灯片 | 否 | 阅读器是独立覆盖层，`S.lbIndex` 等状态不共用 |
| 收藏（相册/目录） | 否 | `favorites.folders` 语义不变；书籍收藏**本期不做**（见 §11） |
| 阅读进度记忆 | 否 | 新增 `books` 命名空间，`history` 不动 |
| 搜索 | 否 | 文档用独立 `S.docQ` |
| 视频播放 | 否 | `isMedia` 白名单不动 |
| 中转区 / 上传 / 测速 / DSH 面板 | 否 | 未触碰相关路由与模块 |
| 移动端手势 | 否 | 阅读器内独立绑定，`#lbStage` 不动 |
| 递归浏览开关 | 否 | 文档扫描恒递归（书库语义需要全局视图） |
| 静态资源压缩（89-105） | 否 | `reader.js` / `reader.css` 走同一压缩分支；`vendor/pdfjs` 是 `.mjs`/`.js`，`COMPRESSIBLE_EXT` 已含 `.js`，`.mjs` 需补一项 |

---

## 7. 零依赖让步说明（Q4 应答）

| 项 | 现状 | 新增后 | 是否破约 |
|---|---|---|---|
| `npm install` | 不需要 | 不需要 | 否 |
| 构建步骤 | 无 | 无（pdf.js 直接用官方预构建单文件） | 否 |
| Node 端第三方依赖 | 0 | 0 | 否 |
| 仓库体积 | — | `public/vendor/pdfjs/` 约 1.4 MB（2 个文件） | 部分 |
| 首屏体积 | 312 KB | 不变（reader.js 与 pdf.js 均按需加载） | 否 |

**让步项**：仓库里多出约 1.4 MB 的第三方静态文件（gzip 后约 450 KB，且只在打开 PDF 时传输）。

**原因**：PDF 是 1000+ 页的规范，含对象流、xref 流、加密、字体子集、JPEG2000/JBIG2 等十余种图像编码。自研解析器不是"多写几百行"，而是一个独立项目的工作量，且必然在畸形文件上崩溃。

**收益**：

1. 省掉全部解析实现与后续维护（Mozilla 维护，Apache-2.0，可商用、可再分发）
2. 分片加载（Range）现成，直接吃到 `sendFile` 已有的 206 能力
3. 渲染质量（字体、透明度、图像解码）与桌面阅读器同级
4. 未来若需要文本层/搜索，pdf.js 已内置，不用换内核

**降级方案（若你要求严格零 vendor）**：`<iframe src="/file?p=x.pdf">` 交给浏览器原生 PDF 插件。代价：iOS Safari 与部分安卓 WebView 行为不一致、无法逐页控制、无法记忆页码、无法双页/缩放统一——**只作为兜底，不作为主方案**。

---

## 8. 性能与体积预算

| 指标 | 目标 | 手段 |
|---|---|---|
| 首屏 JS/CSS | 不增加 | reader 相关全部按需加载 |
| 打开书库（首次） | < 300 ms（1 万文件内） | `/api/docs` 单次扫描 + 5 s 缓存 |
| 打开书库（再次） | < 30 ms | `docCache` 命中 |
| TXT 首屏 | < 200 ms | 只取第一章（Range），不整本下载 |
| TXT 大文件（20 MB） | 可用 | 按章 Range，单次 ≤ 512 KB |
| PDF 首屏 | 首屏页 < 800 ms（本地 LAN） | `rangeChunkSize 256 KB` + `disableAutoFetch` |
| PDF 内存 | < 300 MB（A4 200 页） | 可视页 ±2 保留 canvas，其余 `cleanup()` |
| 服务端常驻增量 | < 15 MB | `docCache` ≤ 2 万条轻量对象，`metaCache` 200 条 LRU |

降级策略（Q7"看情况"）：若实测 `/api/docs` 在超大 root 上超过 1 s，改为"按需展开"（进入 `::books` 才扫描一次并缓存 60 s），接口形状不变。

---

## 9. 风险清单

| # | 风险 | 触发 | 影响 | 对策 |
|---|---|---|---|---|
| R1 | 虚拟节点污染真实树 | 节点复用 `.node` 但 `__dir` 为空 | `expandTo`/`markActive` 报错 | 虚拟节点不写 `__dir`，并在 `markActive` 前过滤 |
| R2 | `S.path` 非空导致按钮误显示 | 见 §4.6 第 4 项 | 误点删除 | 必须同时改 `updateHeader` 的 `noAlbum` |
| R3 | 快捷键双触发 | 阅读器与 `bindKeyboardShortcuts` 同时响应 | 翻页两次 | capture + `stopPropagation`，改 `ui.js` 为 0 行 |
| R4 | **强缓存读到旧文件** | `/file` 走 `sendFile` 的 `immutable`（851） | 替换书籍后仍显示旧内容 | URL 强制带 `v=<mtimeMs>`；文档在 `meta` 与列表里都带 `t` |
| R5 | 编码误判 | 非 UTF-8 且非 GB18030（如 Big5） | 乱码 | 前端提供"编码切换"下拉（utf-8 / gb18030 / big5），`TextDecoder` 原生支持 |
| R6 | 分章漏判 | 无「第X章」结构的书 | 只有一章 | 命中 ≤1 时退化为整本，按比例记进度 |
| R7 | PDF 加密 | 用户 PDF 带密码 | 打不开 | 捕获 `PasswordException`，提示"该文件受密码保护" |
| R8 | 移动端内存 | 大页 PDF 高 DPI | Safari 崩溃 | `devicePixelRatio` 上限 2，单页 canvas 上限 4096 px |
| R9 | `.mjs` 未进压缩白名单 | `COMPRESSIBLE_EXT`（81）无 `.mjs` | pdf.js 裸传 1 MB | 追加 `.mjs` 一项 |
| R10 | 扫描阻塞事件循环 | root 下 2 万文件 | 首屏卡顿 | 上限 2 万 + `fs.opendir` 流式 + 每 500 条让出 |

---

## 10. 验收与回归

**必须回归（逐项手测）**：四视图切换、灯箱翻页/双页/旋转/幻灯片、收藏与取消收藏、进度"上次读到第 X 张"、搜索、视频播放、目录切换与递归开关、移动端手势、中转区上传下载、DSH 面板。

**新增验收**：

1. 侧栏「全部」顶部两个置顶项，筛选时不消失
2. 点进「小说」→ 列出全部 `.txt`，显示章节数与进度
3. 打开一本 GB18030 编码的 txt → 中文不乱码，章节列表正确
4. 读到第 12 章 → 退出 → 重进 → 停在原位置
5. 打开 200 页 PDF → 滚动流畅，页码正确，进度可恢复
6. 替换同名 PDF → 刷新后显示新内容（验证 R4）
7. 关闭 `config.docs.enabled` → 侧栏恢复原样，功能完全回到改动前

**灰度开关**（写入 `config.json` 的 `docs` 段，默认 `true`）：

```json
"docs": { "enabled": true, "txt": true, "pdf": true }
```

关闭后：`renderTree` 不插虚拟节点、`/api/docs` 返回 403、`reader` 不加载。用于出问题时一键回到基线。

---

## 11. 分期与工作量

| 阶段 | 内容 | 估时 | 可独立交付 |
|---|---|---|---|
| P1 | 服务端 `/api/docs` + `/file` + `/api/doc/meta`；TXT 阅读器；侧栏置顶 | 1.5 天 | 是（PDF 入口灰显） |
| P2 | pdf.js 内置；PdfRenderer；双页/缩放 | 2 天 | 是 |
| P3 | 进度 `books`、编码切换、移动端适配、回归 | 1 天 | 是 |

**本期不做**（明确划出，避免范围蔓延）：EPUB/MOBI、在线书源、书籍收藏与历史 tab 聚合、PDF 文本层与搜索、批注、朗读、云同步。

---

## 12. 需要你拍板的 3 个细节

1. **置顶入口的内容范围**：按方案是"root 下**递归聚合全部** txt/pdf"。若你更想要"只认某一个固定文件夹"（例如 `root/小说/`），服务端扫描范围要改成定向，接口形状不变。
2. **PDF 双页**：默认给不给双页模式（复用现有 `dualRtl` 设置），还是先只做单页。
3. **书籍是否要出现在「收藏」「历史」两个 tab**：本期方案是"只在书库列表里显示进度"，不混入现有收藏/历史列表。
