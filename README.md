<div align="center">

# 本地图库

**零依赖的本地看图画廊。一个 Node 服务，电脑 / 手机 / 平板连同一个 WiFi 一起看。**

不用 npm install，不用构建，不联网，不上传。

![Node](https://img.shields.io/badge/node-%E2%89%A518-339933?style=flat-square&logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen?style=flat-square)
![Size](https://img.shields.io/badge/server.js-1%20file-blue?style=flat-square)
![Platform](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)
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

### 三种浏览视图

| 视图 | 说明 | 快捷键 |
|---|---|---|
| 网格 `▦` | 列数 1–8 可调，适合快速扫一遍 | `1` |
| 多列 `▥` | 2–6 列，每列独立流动、图片首尾相接，不会因为行对齐出现空隙。**顺序是左右横排**：第 1 张在左列、第 2 张在右列、第 3 张回到左列……**长按 ▥** 可切列数、调图片大小（60%–150%） | `3` |
| 单列 `▤` | 一列到底，按原图比例无缝连排，像漫画阅读器 | `2` |

四种填充方式（设置里改）：**原图比例**（默认，不裁不拉伸）、裁剪填满、完整显示、拉伸铺满。单列模式永远按原图比例。

### 旋转

`⟳` 或按 `R`：全局 0 → 90 → 180 → 270。旋转后格子按旋转后的真实比例重排，不变形、不裁切。灯箱里也能单独旋转当前这张。

### 自动滚动 / 幻灯片

- `⬇` 或 `空格` 开始 / 停止，到底自动停
- **长按**滚动键、播放键或 ▥ 弹出浮层，里面调滚动速度、滚动间隔、幻灯片间隔，改完立刻生效并自动保存
- 两种方式：**连续滚动**（10–400 px/s 匀速）或**按间隔跳**（每 N 秒翻一屏，1–60 秒可调）
- 播完一整册后：`循环本册` 或 `跳下一册`（只跳有图的相册）

### 手机 / 平板

- `≤900px` 顶栏收成 ☰ + 标题 + 搜索 + 视图 + 全屏 + 设置；`≤760px` 出现底部操作栏（上一屏 / 旋转 / 滚动 / 下一屏）
- 网格按屏幕收敛列数（`≤480px` 最多 3 列，`≤760px` 最多 4 列）
- 搜索折叠成 🔍 浮层，目录选择器支持直接粘贴 Windows 路径
- 灯箱顶栏只留计数 / 旋转 / 播放 / 全屏 / 关闭

### 快捷键

| 键 | 作用 |
|---|---|
| `←` `→` | 灯箱上一张 / 下一张 |
| `空格` | 灯箱里开关幻灯片；页面里开关自动滚动 |
| `R` | 旋转 90° |
| `F` | 全屏 |
| `1` / `2` / `3` | 网格 / 单列 / 多列 |
| `-` / `=` | 减少 / 增加列数 |
| `M` | 收起或展开目录 |
| `Esc` | 关闭灯箱 / 设置 / 选择器 |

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

- 服务端只读文件头解析宽高比（WebP / JPEG / PNG / GIF / BMP），网格先占位再填图，不跳版
- 图片 `Cache-Control: immutable`，第二遍打开基本零延迟
- 懒加载用几何扫描（视口 ±2.5 屏）+ rAF 节流，不依赖 `IntersectionObserver`；连续 4 轮没有新图可加载就自动停，滚动再唤醒
- 递归模式单次上限 20000 张、8 层深，超出会提示

**上万张图**建议别开递归，按文件夹分开看——一次渲染几千个节点是浏览器极限。

---

## 目录结构

```
LocalGallery/
├── server.js                [代码] 服务端，零依赖单文件，唯一入口
├── public/                  [代码] 前端，零构建，由 server.js 直接托管
│   ├── index.html           页面结构（只有骨架，不含样式和脚本）
│   ├── style.css            全部样式
│   └── js/
│       ├── core.js          内核：状态、工具、配置读写、主题与布局、目录树、标题
│       ├── gallery.js       看图：打开目录、渲染、懒加载、自动滚动、灯箱
│       └── ui.js            交互：设置面板、目录选择器、拖入、事件绑定、启动
├── start.bat                [驱动] 双击启动（先释放 8710 端口）
├── stop.bat                 [驱动] 单独释放端口
├── config.example.json      [配置] 配置模板（入库）
├── config.json              [配置] 本地实际配置（gitignore）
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
