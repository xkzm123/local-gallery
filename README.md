<div align="center">

# 本地图库

**零依赖的本地看图画廊。一个 Node 服务，电脑 / 手机 / 平板连同一个 WiFi 一起看。**

不用 npm install，不用构建，不联网，不上传。

![Node](https://img.shields.io/badge/node-%E2%89%A518-339933?style=flat-square&logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square)
![Size](https://img.shields.io/badge/server.js-1%20file-blue?style=flat-square)
![Platform](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)
![Version](https://img.shields.io/badge/version-1.0-blue?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)

</div>

---

## 它解决什么问题

手机拍的照片、下载的漫画、整理好的画集，散在电脑各个文件夹里。想看的时候要么开资源管理器一张张点，要么装个看图软件、导库、等扫描。

这个项目就干一件事：**把你电脑上的某个文件夹，变成一个网页。** 手机连同一个 WiFi，浏览器打开就能翻，翻完关掉。没有账号、没有数据库、没有后台进程。

- 一个 `server.js`，零依赖，`node server.js` 就跑
- 目录在网页里点一下就能换，记在 `config.json`，下次直接进
- 图片走 HTTP Range + 强缓存，第二遍打开基本零延迟

---

## 快速开始

**1. 装 Node.js**（18 或更新，[nodejs.org](https://nodejs.org) 下 LTS 版就行）

**2. 双击 `start.bat`**（macOS / Linux 用 `node server.js`）

```
  +---------------------------------------------
  |  Local Gallery · 本地图库
  +---------------------------------------------
  |  图库    : 还没设置 → 在网页里点「更改图库目录」
  |  配置    : ...\LocalGallery\config.json
  |  本机    : http://localhost:8710
  |  局域网  : http://192.168.1.17:8710
  +---------------------------------------------
  |  手机 / 平板：打开「局域网」那一行（同一 WiFi）
  |  Ctrl+C 停止服务
```

`start.bat` 自己会先打印三步提示（Node 版本 → 图库目录来源 → 端口是否被占），
启动失败时还会给出排查方向；`stop.bat` 只干一件事：把端口上的进程收掉。

**3. 打开 `http://localhost:8710`，点「更改图库目录」，挑一个放图片的文件夹**

搞定。手机 / 平板连同一个 WiFi，打开上面 `局域网` 那一行就行。

> 也可以把文件夹直接拖到 `start.bat` 上：`node server.js --root="D:\图片"`

---

## 功能

### 四种浏览视图

| 视图 | 说明 | 快捷键 |
|---|---|---|
| 网格 `▦` | 列数 1–8 可调，自适应卡片与间距，快速纵览画廊 | `1` |
| 瀑布多列 `▥` | 2–6 列独立流动、图片首尾相接，横向错落排列，**长按 ▥** 可切列数与缩放 (60%–150%) | `3` |
| 单列长条 `▤` | 一列到底，原图比例无缝连排，手机竖屏最佳阅读器体验 | `2` |
| 双页翻页 `📖` | **全新：漫画双页模式**。支持日漫右往左 (RTL) 或传统从左往右，可设置首页作为单封面 | `4` |

四种填充方式（设置里改）：**原图比例**（默认，不裁不拉伸）、裁剪填满、完整显示、拉伸铺满。单列与双页模式永远按原图比例。

### 手机局域网扫码直连

电脑点顶栏或设置里的「手机连接」，立即弹出高清矢量二维码（纯算法生成，无需联网）。手机连接同一个 WiFi，用微信或自带相机一扫即开，无需手动输入 IP 与端口。

### 收藏夹与阅读进度记忆

- **相册收藏**：相册卡片、目录右键、顶栏星标都能收藏整个相册；侧栏可在「目录 / ⭐️ 收藏 / 🕒 历史」间自由切换。（单张图片的收藏已取消）
- **自动记忆阅读进度**：自动记录各相册阅读位置，再次打开时弹出「上次阅读到第 X 张 · 继续阅读」浮动提示，一键直达。

### 详细信息面板与原图查看

- 在灯箱中按 `I` 或点击 ℹ️，呼出高清元数据面板：文件名、分辨率宽高、宽高比、文件体积、修改日期、缩放倍率。
- 支持 `1:1` 原图大小像素级对比与一键原图下载。

### 多媒体与视频扩展

除常规图片外，自动支持 `.mp4`, `.webm`, `.mov`, `.mkv` 视频文件。画廊自动标记视频徽章，灯箱内置 HTML5 极速流式播放，支持进度拖拽与循环播放。

### 旋转与自动滚动 / 幻灯片

- `⟳` 或按 `R`：全局 0 → 90 → 180 → 270 旋转。
- `⬇` 或 `空格`：开始 / 停止自动滚动或幻灯片播放。长按调速（10–400 px/s 匀速，或 1–60 秒整屏跳）。

### 移动端与触控手势优化

- **全屏手势**：灯箱内支持横向左右滑动手势翻页、双击 2.2x 快速放大/复原、双指捏合缩放（Pinch-to-zoom）、下滑退出灯箱。
- **移动端布局**：移动端专用底部悬浮药丸触控条，顶栏折叠搜索与侧边栏平滑抽屉。

### 快捷键

| 键 | 作用 |
|---|---|
| `←` `→` | 灯箱上一张 / 下一张（或左右滑动） |
| `空格` | 灯箱里开关幻灯片；页面里开关自动滚动 |
| `R` | 画面顺时针旋转 90° |
| `F` | 全屏沉浸模式 |
| `1` / `2` / `3` / `4` | 网格 / 单列条漫 / 多列瀑布流 / 双页漫画 |
| `-` / `=` | 减少 / 增加网格列数 |
| `I` | 查看图片元数据详情 (灯箱中) |
| `/` | 快速聚焦搜索框 |
| `?` | 呼出快捷键帮助指南 |
| `M` | 收起或展开目录侧栏 |
| `Esc` | 退出灯箱 / 全屏 / 设置 / 弹窗 |

---

## 配置文件

位置：**`gallery/config.json`**，和 `server.js` 同级。首次保存时自动生成；仓库里只有 `config.example.json` 模板（本地配置已 gitignore，不会带你的路径进版本库）。

文件带中文注释（JSONC），服务端读的时候忽略注释，写的时候重新生成，注释不会丢。记事本存成带 BOM 的 UTF-8 也能读。

```jsonc
{
  // === 图库根目录 ==========================================
  "root": "",            // 留空 = 启动后在网页里选

  // ui = 界面与浏览的默认设置
  "ui": {
    "view": "grid",      // grid 网格 / two 多列 / single 单列
    "cols": 4,           // 网格列数 1-8
    "gap": 4,            // 图片间距 0-24 px
    "fit": "auto",       // auto / cover / contain / fill
    "theme": "light",    // light / dark
    "rot": 0,            // 初始旋转 0 / 90 / 180 / 270
    "autoSpeed": 90,     // 连续滚动速度 10-400 px/s
    "autoMode": "scroll",// scroll 连续 / step 按间隔
    "autoStep": 6,       // 按间隔跳的秒数 1-60
    "slideSec": 6,       // 幻灯片间隔 1-30
    "playMode": "loop",  // loop 循环本册 / next 跳下一册
    "twoH": 100,         // 多列图片缩放 60-150 %
    "twoCols": 2,        // 多列列数 2-6
    "recursive": false,  // 默认读取所有子文件夹
    "showIndex": true,   // 图片上显示序号
    "sort": "name"
  }
}
```

**收藏 / 阅读进度 / 中转区**不在 `config.json` 里，存在同目录的 **`userdata.json`**：翻页时只重写这个 2KB 的小文件，`config.json` 只在你改设置时才动。旧版本自动迁移，不用手动搬。

**任何设置改动都会自动保存**（防抖 250ms），滑块松手立刻存一次，页面隐藏 / 关闭时用 `keepalive` 补发一次。每次保存服务端会打印 `[gallery] 已保存配置 -> ...`，可以确认到底写没写进去。

---

## 命令行

```bash
node server.js                       # 默认 8710
node server.js --port=8711           # 换端口
node server.js --root="D:\图片"      # 直接指定图库目录
node server.js --no-open             # 不自动开浏览器
node server.js --no-kill             # 端口被占时不自动清理
```

`start.bat` 会先 `netstat` 找到占用 8710 的进程并 `taskkill`，再启动服务；`stop.bat` 单独释放端口（`stop.bat 8711` 停别的端口）。两个脚本都用 `%~dp0` 定位项目根目录，双击就能跑。

---

## 接口

| 路径 | 说明 |
|---|---|
| `GET /api/info` | 根目录、端口、局域网地址、配置路径 |
| `GET /api/config` | 读取配置 |
| `POST /api/config` | 保存配置 `{ root?, ui? }` |
| `GET /api/drives` | 盘符 + 常用位置 |
| `GET /api/browse?p=DIR` | 列任意目录的子文件夹（目录选择器用） |
| `GET /api/list?p=REL` | 图库内的内容；`&recursive=1` 递归 |
| `GET /img?p=REL` | 图片字节，支持 Range / ETag / 强缓存 |

**安全边界**：`/api/list` 和 `/img` 只能访问 `root` 以内的路径，`..`、绝对路径、盘符一律 403；服务端不提供写入 / 删除图库的接口。

---

## 性能

- 静态资源（HTML / CSS / JS）在进程内一次性压成 **Brotli + Gzip** 两份副本：首屏从 312 KB 降到 **≈ 73 KB**，之后每个文件只按 `Accept-Encoding` 挑一份发出去，不再重复压
- 静态资源带 `ETag` + `must-revalidate`，二次访问只走 304，不重传正文
- 大 JSON 响应（相册列表 40 KB 级）走异步 gzip，不阻塞事件循环
- 服务端只读文件头解析宽高比（WebP / JPEG / PNG / GIF / BMP），网格先占位再填图，不跳版
- 图片 `Cache-Control: immutable`，第二遍打开基本零延迟
- 懒加载用 `IntersectionObserver`（视口外扩 120%），进入视口才设 `src`，不预取整册
- 搜索输入防抖 120 ms，侧栏筛选同样防抖，敲字不再触发全量重绘
- **两个侧边面板（互传中转 / DSH 监控）点开才加载**：不点开就不下载那 71 KB 脚本、也不挂那 60 个监听器
- **宽高索引落盘**：`.cache/media-index.json` 记住每张图的宽高，重启后不用把文件头再读一遍
- 递归模式单次上限 20000 张、8 层深，超出会提示

**上万张图**建议别开递归，按文件夹分开看——一次渲染几千个节点是浏览器极限。

---

## 目录结构

```
LocalGallery/
├── server.js                [代码] 服务端入口：启动、路由注册、静态托管
├── lib/
│   └── dsh.js               [代码] DeepSeek Harness 会话读取与 ACP 桥接
├── public/                  [代码] 前端，零构建，由 server.js 直接托管
│   ├── index.html           页面结构（只有骨架，不含样式和脚本）
│   ├── style.css            全部样式
│   └── js/
│       ├── core.js          内核：状态、工具、配置读写、主题与布局、目录树、标题
│       ├── gallery.js       看图：打开目录、渲染、懒加载、自动滚动、灯箱
│       ├── ui.js            交互：设置面板、目录选择器、拖入、事件绑定、启动
│       ├── transfer.js      互传中转面板（点开才加载）
│       └── dsh.js           DSH 监控面板（点开才加载）
├── docs/                    设计与优化文档（优化规划书等）
├── tools/                   与本服务无关的独立脚本（不参与运行）
├── assets/                  图标与预览图
├── start.bat                [驱动] 双击启动（先释放 8710 端口）
├── stop.bat                 [驱动] 单独释放端口
├── config.example.json      [配置] 配置模板（入库）
├── config.json              [配置] 本地实际配置：root + ui + perf（gitignore）
├── userdata.json            [配置] 收藏 / 阅读进度 / 中转区（gitignore）
└── README.md                文档
```

前端三个脚本按 **core → gallery → ui** 顺序加载，共用同一个全局词法作用域（不是 ES module，`file://` 直接打开也能跑）：

| 文件 | 管什么 | 典型内容 |
|---|---|---|
| `core.js` | 状态与基础设施 | `S` 状态对象、`$`/`$$`/`el`、`toast`、`api`、配置读写 `loadConfig`/`saveConfig`、`applyTheme`/`applyLayoutVars`、目录树 `renderTree`、`updateHeader` |
| `gallery.js` | 看图的整条链路 | `openDir`、`render`、`cellEl`、`applyBoxes`、懒加载 `sweepNow`/`loadCell`、自动滚动与幻灯片、灯箱 `openLB`/`showLB`/`fitLB` |
| `ui.js` | 界面控制与事件 | 设置面板、目录选择器、拖入文件夹、`bind()` 里所有监听与快捷键、末尾 `boot()` |

改样式只动 `style.css`；加交互优先看 `ui.js`；渲染逻辑在 `gallery.js`。

---

## 常见问题

**启动脚本乱码 / 报「不是内部或外部命令」**
两个 bat 都是 **CRLF 换行 + 纯 ASCII**：cmd 解析批处理用的是启动那一刻的控制台代码页，UTF-8 中文在 GBK 控制台下会被错位解码，某些字节对会被当成 `&` `|` 把命令切断（双击运行时尤其容易踩）。所以提示文字用英文，中文横幅交给 `server.js` 打印（`chcp 65001` 之后输出才是对的）。用编辑器改脚本后，记得保持 CRLF 和 ASCII。

**旧快捷方式打不开了**
`start.bat` / `stop.bat` 已回到项目根目录（v1.8 起），原来指向 `scripts\` 的快捷方式删掉重建一次即可。

**端口 8710 被占用**
已内置自动清理。若被其它程序反复抢占，用 `node server.js --port=8711`。

**手机连不上**
检查 Windows 防火墙有没有放行 Node.js 的入站连接：

```bat
netsh advfirewall firewall add rule name="Gallery 8710" dir=in action=allow protocol=TCP localport=8710
```

**页面空白 / 一直转圈**
看命令行窗口有没有报错，浏览器 F12 看 Console。多数是 `config.json` 里的 `root` 路径已不存在，重新选一次目录即可。

**配置读不出来**
服务端会明确报错并保留原文件，不再静默清空。点空状态里的「重新选择图库目录」即可覆盖修复。

**多列模式的顺序**
左右横排：第 1 张在第 1 列、第 2 张在第 2 列、第 3 张回到第 1 列，以此类推；换相册（分组标题）后重新从第一列开始。列是各自独立流动的，所以只有当同一排两张高度差不多时，视觉上才会形成整齐的「行」——这是为了不出现因为行对齐产生的空隙。

---

## 更新日志

### v1.0 · 2026-11-28 · 首个正式发布版

- **对外版本号从 1.0 起算**：此前 v1.0–v2.1 是开发期迭代号，本版起统一为正式版本线，GitHub 上打 `v1.0` 标签
- 本版内容 = 开发期全部能力快照：四种浏览视图、双页漫画、手机局域网扫码、收藏与阅读进度、视频播放、中转区互传、DSH 面板、静态资源 Brotli/Gzip 预压缩（首屏 312 KB → 59 KB）
- 新增文档：`docs/优化规划书.md`（性能与结构优化）、`docs/PDF与小说阅读-技术方案.md`（下一阶段规划）

### v2.1 · 2026-11-28

- **静态资源压缩**：HTML / CSS / JS 在进程内预生成 Brotli + Gzip 两份副本，首屏从 312 KB 降到 **59 KB**（-81%）；带 `Vary` 与 `must-revalidate`，二次访问只走 304
- **两个侧边面板改为点开才加载**：`transfer.js` / `dsh.js` 从 `ui.js` 拆出，首次点开「互传中转」「DSH」才下载并初始化，`ui.js` 从 3316 行降到 1446 行，首屏少 60 个监听器
- **收藏 / 历史 / 中转区搬到 `userdata.json`**：翻页不再每秒重写 `config.json`，旧配置首次启动自动迁移
- **宽高索引落盘**：`.cache/media-index.json`，重启后第一次进相册不再逐张读文件头
- **灯箱预取后 5 张**，翻页基本不用等
- 搜索输入与侧栏筛选加 120ms 防抖；CPU 温度采样从 8s 放宽到 30s
- 清理 16 条无用样式、删除未被调用的 `currentLabel()`；`lumen-dl.user.js` 移到 `tools/`

### v2.0 · 2026-11-21

- **前端按功能拆成 5 个文件**：`index.html`（结构）、`style.css`（样式）、`js/core.js`（内核）、`js/gallery.js`（看图）、`js/ui.js`（交互），`index.html` 从 3329 行降到 316 行
- 拆分按原代码里的分区注释切，一处未改：原来包住整个前端的 IIFE 换成三个经典脚本共用全局词法作用域，标识符零重命名（拆分前后去空白逐字比对一致）
- 脚本按 core → gallery → ui 顺序引入；`server.js` 的静态托管原本就支持子目录，`/js/*.js` 直接由它发，MIME 走已有的 `text/javascript`
- 结构：核心状态与工具在 core，渲染与灯箱在 gallery，面板 / 选择器 / 事件 / 启动在 ui

### v1.9 · 2026-11-21

- **多列模式顺序改成左右横排**：第 1 张进第 1 列、第 2 张进第 2 列、第 3 张回到第 1 列……换相册（分组标题）后重新从第一列开始
- 实现方式从 CSS 多列（`column-count` + `column-fill: balance`，逻辑上是「先填满一列再换下一列」）换成 JS 建 N 个 flex 列、按序轮询塞进去；列内依旧首尾相接，所以不会有行对齐的空隙
- 切换视图 / 改列数时按布局签名（`S._layoutSig`）重建 DOM，光靠 CSS 改不动顺序
- 列间距改由 `.col` 的 `gap` 统一控制，`.cell` 在外层 margin 归零，边缘留白不再叠加

### v1.8 · 2026-11-21

- **删掉门户相关残留**：`public/guest.html`、`public/devices.html`、`guest.example.json`、`.guest-log.json` 一并删除，服务端去掉 DNS 劫持、`--portal` / `--dns` / `--dns-upstream`、`/guest*` 与 `/api/guest/devices`；现在只剩图库本身
- **CSS / JS 内联**：`public/style.css`、`public/app.js` 合并进 `index.html` 的 `<style>` / `<script>`，`public/` 只剩一个文件
- **启停脚本搬回根目录**：`start.bat` / `stop.bat` 放回 `LocalGallery\`，用 `%~dp0` 定位；`start.bat` 输出改成三步提示（Node 版本 → 图库目录来源 → 端口是否被占），失败时给出排查方向，`taskkill` 被拒绝也会如实报出来；脚本正文保持纯 ASCII + CRLF（cmd 按启动时的控制台代码页解析批处理，中文会被错位切行），中文横幅改由 `server.js` 打印
- 删掉 `scripts/` 目录与 `.gitignore` 里的门户条目

### v1.7 · 2026-11-21

- **彻底删除局域网互传（中转站）**：接口、页面、登记表、SSE 推送、分片上传 / 断点续传、md5 校验、「发送到」快捷方式全部移除，服务端不再有任何文件互传通道
- 删除 `public/drop.html`、`tools/`、`.drops.json`，去掉 `--drop` / `--allow-upload` 参数；图库顶栏的 ⤴ 入口、门户默认链接里的「中转站」同步去掉
- 服务端去掉 `requestTimeout = 0`（原本是为传大文件开的）和 `crypto` 依赖；`/drop`、`/api/drop/*`、`/d/:id` 现在一律 404

### v1.6 · 2026-11-21

- **目录整理**：`start.bat` / `stop.bat` 移入 `scripts/`，脚本用 `%~dp0..` 定位项目根目录；根目录只留代码（`server.js`、`public/`）、配置模板和 README
- **移除 `docs/`**：README 截图 8 张 + 中转站调研方案一并删除，README 里的图片引用同步清掉（旧图仍可从 Git 取回：`git show ea1b7d7:docs/img/01-albums.jpg`）
- `tools/sendto.ps1` 随后在 v1.7 与中转站一起删除

### v1.5 · 2026-11-05

- 修掉两个 Windows 上的坑：批处理用 LF 换行时 `chcp 65001` 之后 cmd 会吃掉字符（改成 CRLF）；PowerShell 5.1 的 `-Body` 传字符串会按 ASCII 发出去，中文路径变乱码（改成 UTF-8 字节 + `charset=utf-8`）

### v1.4 · 2026-11-05

- 新增「浏览文件…」服务端文件选择器（`/api/browse?files=1`）

### v1.3 · 2026-11-05

- 新增**访客门户**：`--portal` 在 80 端口把任何请求 302 到 `/guest`；`--dns` 劫持 4 个联网探测域名（其余透明转发），别人连上 WiFi 自动弹出说明页
- 新增**设备看板** `/guest/devices`：并发 ping 扫 `/24` + 读 ARP 表列出在线设备，并记录每次打开门户的 IP / 浏览器 / 时间
- 门户跳转改用 `req.socket.localAddress`，多网卡（热点 / VPN）时不再把客人送到连不上的地址
- `lanAddresses()` 把 `192.168.137.1`（Windows 移动热点固定地址）排到最后

### v1.2 · 2026-11-05

- `lanAddresses()` 优先返回私网地址（192.168 / 10 / 172.16-31），VPN 虚拟网卡不再抢第一行

### v1.1 · 2026-11-05

修掉一批影响日常使用的问题：

| 位置 | 问题 |
|---|---|
| 多列模式 | **只剩左边一列**：`column-fill: auto` 在容器高度不受限时会把全部内容塞进第一列 |
| 旋转 | 180° 完全不生效（只有 90/270 走了旋转分支） |
| 列数 | 配置里存的 `cols` 被视口自适应覆盖，重开就变回默认 |
| 自动滚动 | 「按间隔跳」被兜底逻辑掐掉平滑滚动，每轮只挪几像素 |
| 根目录 | 空目录自动钻进最大子相册，相册墙永远看不到、URL 也不同步 |
| 搜索 | 搜索词跨目录残留，进新相册直接「没有匹配的图片」 |
| 灯箱 | 触屏滑动翻页后 `rotate` 丢失导致图片被拉伸 |
| 懒加载 | 扫描轮询永不停止，图多时每 600ms 全量 `getBoundingClientRect` |
| 快捷键 | 切视图 / 改列数不落盘；空格键与按钮焦点互相抵消；`F` 在 iOS 上抛 `TypeError` |
| 手机底栏 | 上一屏 / 下一屏两个按钮没有任何绑定 |
| 目录选择器 | 手打 / 粘贴的路径被覆盖，点「使用此文件夹」装的是上次浏览的目录 |
| `config.json` | 带 BOM 或写坏时静默清空 `root` |
| `/img` | 206 分支的读流没挂 `error` 监听，读失败会让整个进程退出 |
| 列表缓存 | 只看目录 mtime，原地替换图片后大小 / 宽高一直是旧值 |
| `start.bat` | 拖文件夹进来时尾反斜杠让 `--root` 的引号被转义，目录被静默忽略（已在 v1.8 修） |

新增：**灯箱顶栏全屏按钮 ⛶**（与 `F` 键、顶栏 ⛶ 同一套逻辑）。

---

## 许可

MIT
