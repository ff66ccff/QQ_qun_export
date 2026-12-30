# 群成员导出油猴脚本 — 实现计划

> 这是初版实施记录。下文的 200 条分页、代码块和测试命令仅供回溯。当前分页为 40 条，构建和验证请按 [README](../../../README.md) 操作。

> **For agentic workers:** REQUIRED SUB-SKILL: 使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现本计划。

**Goal:** 为 qun.qq.com 成员管理页构建一个油猴脚本：浮动面板列出全部群（我创建的/我管理的/我加入的），支持搜索、单群导出 CSV、一键导出全部群（每群一个 CSV）。

**Architecture:** 纯接口方案。脚本直接调用两个已探明的 qun.qq.com 官方接口（`get_group_list` 拉群列表，`search_group_members` 按 `st/end` 游标翻页拉成员），本地实现标准 QQ `bkn` 计算，CSV 纯函数生成，UI 为注入 DOM 的浮动面板。源码分模块 + 小构建脚本拼接成单个 `.user.js`，核心逻辑可在 Node 中单元测试。

**Tech Stack:** 原生 JS（无依赖）、Node.js `node:test`（测试）、Node 构建脚本拼接。目标管理器：Tampermonkey（兼容 Violentmonkey）。

## Global Constraints

- 目标 URL 严格 `https://qun.qq.com/*`；`@run-at document-start`（UA 覆盖需在页面脚本前生效）
- 必须强制桌面 UA + 拦截 `#/mobile` 重定向（用户浏览器 UA 是 Android 移动端标识）
- 接口表单体为 `application/x-www-form-urlencoded`；请求需 `credentials: "include"` 携带 Cookie
- 群列表响应三分类 `create`/`manage`/`join` 互不重叠；`gn` 群名含 HTML 实体需解码
- 成员接口 `st/end` 为含端点游标，单次上限 `max_count=200`；脚本每请求 200 条，间隔 400ms
- CSV 必须带 UTF-8 BOM（`\uFEFF`）；字段含逗号/引号/换行时按 RFC4180 转义
- 文件名 `{群名}_{群号}.csv`，清洗 `\/:*?"<>|`，群名解码 HTML 实体
- 全导出顺序：我创建的 → 我管理的 → 我加入的；每群一个独立 CSV；群间间隔 500ms；可取消
- 面板 UI 保持工整即可，不追求视觉美化
- 模块边界：`core.js` 纯逻辑（无 DOM/GM 依赖，Node 可测）；`ui.js`/`main.js` 仅浏览器；`ua-fix.js` 仅浏览器且必须在 bundle 最前

---

## 文件结构

```
D:\QQ群管理\qun_export\
├─ header.txt           油猴元数据块（bundle 首部）
├─ build.js             Node 构建脚本：拼接 → dist/qun_export.user.js
├─ package.json         scripts: build / test
├─ src\
│  ├─ ua-fix.js         桌面版强制（UA 覆盖 + #/mobile 拦截）
│  ├─ core.js           纯逻辑：bkn、cookie、解码、CSV、API 客户端（UMD）
│  ├─ ui.js             浮动面板（DOM，浏览器）
│  └─ main.js           导出编排 + boot 接线（浏览器）
├─ test\
│  └─ core.test.js      core.js 单元测试（node:test）
└─ dist\
   └─ qun_export.user.js  ← 最终交付物
```

Bundle 拼接顺序：`header.txt → ua-fix.js → core.js → ui.js → main.js`

---

## Task 1 — 脚手架：目录、构建脚本、元数据头

**Files:** `D:\QQ群管理\qun_export\{package.json, header.txt, build.js, src\.gitkeep, test\.gitkeep, dist\.gitkeep}`

**步骤：**

1. 在 `D:\QQ群管理\` 下创建 `qun_export` 目录及子目录：
   ```bash
   mkdir -p /sessions/dazzling-busy-einstein/mnt/QQ群管理/qun_export/{src,test,dist}
   ```

2. 验证 Node 可用（需 ≥18 支持 `node:test`）：
   ```bash
   node --version
   ```
   若低于 18 或不存在，安装 Node 20（VM 内）后再继续。

3. 写 `package.json`：
   ```json
   {
     "name": "qun-member-export",
     "version": "1.0.0",
     "private": true,
     "scripts": {
       "build": "node build.js",
       "test": "node --test test/"
     }
   }
   ```

4. 写 `header.txt`（bundle 首部）：
   ```
   // ==UserScript==
   // @name         群成员导出助手 (QQ群管理)
   // @namespace    qun-export
   // @version      1.0.0
   // @description  在 qun.qq.com 成员管理页提供面板，列出全部群（我创建的/我管理的/我加入的），搜索并按群导出成员 CSV；支持一键导出全部群（每群一个 CSV）
   // @author       66ccff
   // @match        https://qun.qq.com/*
   // @run-at       document-start
   // @grant        GM_download
   // @user-agent   Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36
   // ==/UserScript==
   ```

5. 写 `build.js`：
   ```js
   const fs = require("fs");
   const path = require("path");

   const ROOT = __dirname;
   const DIST = path.join(ROOT, "dist");
   if (!fs.existsSync(DIST)) fs.mkdirSync(DIST, { recursive: true });

   const parts = ["header.txt", "src/ua-fix.js", "src/core.js", "src/ui.js", "src/main.js"];
   const out = parts
     .map((p) => fs.readFileSync(path.join(ROOT, p), "utf8").replace(/\s+$/, ""))
     .join("\n\n");

   const dest = path.join(DIST, "qun_export.user.js");
   fs.writeFileSync(dest, out);
   console.log("Built", dest, "(" + out.length + " bytes)");
   ```

6. 临时创建空的 `src/ua-fix.js`（内容 `// placeholder`），运行构建验证流水线：
   ```bash
   cd /sessions/dazzling-busy-einstein/mnt/QQ群管理/qun_export && echo '// placeholder' > src/ua-fix.js && node build.js
   ```
   预期输出：`Built .../dist/qun_export.user.js (NNN bytes)`。

7. 若 `qun_export` 内初始化 git（可选，但建议便于逐任务提交）：
   ```bash
   git init && git add -A && git commit -m "scaffold: build pipeline"
   ```

**验收：** `node build.js` 成功输出 `dist/qun_export.user.js`，内容含 header 元数据。

---

## Task 2 — ua-fix.js：桌面版强制

**Files:** `src/ua-fix.js`（Task 1 已创建占位）

**接口：** 无导出；副作用：覆盖 `navigator.userAgent`、拦截 `#/mobile` 重定向。必须在 bundle 中位于 core/ui/main 之前执行。

**步骤：** 用以下完整代码覆盖 `src/ua-fix.js`：

```js
/* qun_export UA fix — 强制桌面版（浏览器，document-start 执行） */
(function () {
  "use strict";
  const DESKTOP_UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  try {
    Object.defineProperty(navigator, "userAgent", { get: () => DESKTOP_UA, configurable: true });
    if (navigator.userAgentData) {
      Object.defineProperty(navigator, "userAgentData", {
        get: () => ({
          mobile: false,
          brands: [
            { brand: "Chromium", version: "126" },
            { brand: "Not.A-Brand", version: "99" },
            { brand: "Google Chrome", version: "126" },
          ],
          platform: "Windows",
        }),
        configurable: true,
      });
    }
  } catch (e) { /* UA 覆盖失败不阻塞脚本 */ }

  const FIX_HASH = "#/member-manage/base-manage";
  const normalizeHash = () => {
    const h = location.hash;
    if (h === "#/mobile" || h.startsWith("#/mobile/") || h.startsWith("#/mobile?")) {
      location.replace(FIX_HASH + h.slice("#/mobile".length));
    }
  };
  normalizeHash();
  window.addEventListener("hashchange", normalizeHash);
  setTimeout(normalizeHash, 800);
  setTimeout(normalizeHash, 3000);
})();
```

**验证：** `node --check src/ua-fix.js` 无报错。

**提交：** `git add -A && git commit -m "ua-fix: force desktop UA + block #/mobile redirect"`

---

## Task 3 — core.js：纯逻辑模块

**Files:** `src/core.js`

**接口（导出对象，供 ui/main 与测试使用）：**
- `calcBkn(skey) → string`
- `getSkey(cookieStr) → string`（`skey` 优先，其次 `p_skey`）
- `decodeHtml(str) → string`
- `cleanFileName(name) → string`
- `csvEscape(value) → string`
- `formatDate(ts) → string`（Unix 秒 → `YYYY-MM-DD`，非法输入返回空串）
- `buildCsv(members, levelname, gc, gn) → string`（含 BOM）
- `getGroupList(bkn) → Promise<resp>`
- `getMembers(bkn, gc, st, end) → Promise<resp>`

**步骤：** 写完整 `src/core.js`：

```js
/* qun_export core — 纯逻辑，浏览器与 Node 测试共用（UMD） */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.QEX = root.QEX || {};
    root.QEX.core = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- bkn ---------- */
  function calcBkn(skey) {
    if (!skey) return "";
    let hash = 5381;
    for (let i = 0; i < skey.length; i++) {
      hash += (hash << 5) + skey.charCodeAt(i);
    }
    return (hash & 2147483647).toString();
  }

  function parseCookie(cookieStr, name) {
    if (!cookieStr) return "";
    for (const part of cookieStr.split(";")) {
      const eq = part.indexOf("=");
      if (eq < 0) continue;
      if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
    }
    return "";
  }

  function getSkey(cookieStr) {
    return parseCookie(cookieStr, "skey") || parseCookie(cookieStr, "p_skey");
  }

  /* ---------- 文本 ---------- */
  function decodeHtml(str) {
    if (!str) return "";
    if (typeof document !== "undefined") {
      const div = document.createElement("div");
      div.innerHTML = str;
      return div.textContent || "";
    }
    return str
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  }

  function cleanFileName(name) {
    return (decodeHtml(name) || "")
      .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60) || "群";
  }

  function csvEscape(value) {
    const s = value == null ? "" : String(value);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function formatDate(ts) {
    if (!ts) return "";
    const d = new Date(Number(ts) * 1000);
    if (isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  /* ---------- CSV ---------- */
  const HEADERS = ["QQ号", "昵称", "群名片", "群角色", "性别", "Q龄", "入群时间", "最后发言时间", "等级", "积分", "等级名", "群号", "群名"];
  const ROLE_MAP = { 0: "群主", 1: "管理员", 2: "成员" };
  const GENDER_MAP = { 0: "男", 1: "女", "-1": "未知" };

  function memberToRow(m, levelname, gc, gn) {
    const level = m.lv ? m.lv.level : "";
    const g = m.g == null ? "-1" : m.g;
    return [
      m.uin,
      m.nick,
      m.card,
      ROLE_MAP[m.role] != null ? ROLE_MAP[m.role] : m.role,
      GENDER_MAP[g] != null ? GENDER_MAP[g] : m.g,
      m.qage,
      formatDate(m.join_time),
      formatDate(m.last_speak_time),
      level,
      m.lv ? m.lv.point : "",
      levelname && level != null && levelname[level] ? levelname[level] : "",
      gc,
      gn,
    ];
  }

  function buildCsv(members, levelname, gc, gn) {
    const lines = [HEADERS.map(csvEscape).join(",")];
    for (const m of members || []) {
      lines.push(memberToRow(m, levelname, gc, gn).map(csvEscape).join(","));
    }
    return "\uFEFF" + lines.join("\r\n");
  }

  /* ---------- API 客户端 ---------- */
  function apiPost(urlPath, params) {
    return fetch("https://qun.qq.com" + urlPath, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
      credentials: "include",
    }).then((r) => r.json());
  }

  function getGroupList(bkn) {
    const ts = Date.now();
    return apiPost("/cgi-bin/qun_mgr/get_group_list?bkn=" + bkn + "&ts=" + ts, { bkn: bkn });
  }

  function getMembers(bkn, gc, st, end) {
    const ts = Date.now();
    return apiPost(
      "/cgi-bin/qun_mgr/search_group_members?bkn=" + bkn + "&ts=" + ts,
      { st: st, end: end, sort: 1, gc: gc, group_id: gc, bkn: bkn }
    );
  }

  return { calcBkn, getSkey, decodeHtml, cleanFileName, csvEscape, formatDate, buildCsv, getGroupList, getMembers, HEADERS };
});
```

**验证：** `node --check src/core.js` 无报错；`node -e "const c=require('./src/core.js'); console.log(c.calcBkn('a'))"` 输出 `177670`。

**提交：** `git add -A && git commit -m "core: bkn/csv/format/api client pure logic"`

---

## Task 4 — 单元测试 + 跑通

**Files:** `test/core.test.js`

**步骤：** 写完整 `test/core.test.js`：

```js
/* tests for src/core.js — run: node --test test/ */
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/core.js");

test("calcBkn 已知向量", () => {
  assert.equal(core.calcBkn("a"), "177670");
  assert.equal(core.calcBkn("ab"), "5863208");
  assert.equal(core.calcBkn(""), "");
  assert.equal(core.calcBkn(null), "");
  assert.match(core.calcBkn("随便什么key"), /^\d+$/);
});

test("getSkey skey 优先于 p_skey", () => {
  assert.equal(core.getSkey("uin=123; skey=@abc; p_skey=@xyz"), "@abc");
  assert.equal(core.getSkey("uin=123; p_skey=@xyz"), "@xyz");
  assert.equal(core.getSkey("nothing=1"), "");
  assert.equal(core.getSkey(""), "");
});

test("decodeHtml 处理 HTML 实体", () => {
  assert.equal(core.decodeHtml("S*U&nbsp;S*A&nbsp;女装组"), "S*U S*A 女装组");
  assert.equal(core.decodeHtml("a&amp;b&quot;c"), 'a&b"c');
  assert.equal(core.decodeHtml(""), "");
  assert.equal(core.decodeHtml(null), "");
});

test("cleanFileName 清洗非法字符", () => {
  assert.equal(core.cleanFileName('a/b\\c:d*e?f"g<h>i|j'), "a_b_c_d_e_f_g_h_i_j");
  assert.equal(core.cleanFileName("  群名  "), "群名");
  assert.equal(core.cleanFileName(""), "群");
});

test("csvEscape 转义规则", () => {
  assert.equal(core.csvEscape("plain"), "plain");
  assert.equal(core.csvEscape("a,b"), '"a,b"');
  assert.equal(core.csvEscape('a"b'), '"a""b"');
  assert.equal(core.csvEscape("a\nb"), '"a\nb"');
  assert.equal(core.csvEscape(""), "");
  assert.equal(core.csvEscape(null), "");
});

test("formatDate Unix 秒 → YYYY-MM-DD", () => {
  assert.equal(core.formatDate(1727764101), "2024-10-01");
  assert.equal(core.formatDate(0), "");
  assert.equal(core.formatDate(null), "");
  assert.equal(core.formatDate("not-a-number"), "");
});

test("buildCsv 产出 BOM + 表头 + 数据行", () => {
  const members = [
    { uin: 296120803, nick: "Electron", card: "", role: 0, g: 0, qage: 17,
      join_time: 1727764101, last_speak_time: 1727768823, lv: { point: 0, level: 1 } },
    { uin: 2443637664, nick: "𓉈", card: "卡,片", role: 2, g: 1, qage: 9,
      join_time: 1727764113, last_speak_time: 1727768772, lv: { point: 5, level: 2 } },
  ];
  const csv = core.buildCsv(members, { 1: "潜水", 2: "冒泡" }, 663117283, "测试群");
  assert.ok(csv.startsWith("\uFEFF"));
  const lines = csv.replace("\uFEFF", "").split("\r\n");
  assert.equal(lines[0], "QQ号,昵称,群名片,群角色,性别,Q龄,入群时间,最后发言时间,等级,积分,等级名,群号,群名");
  assert.equal(lines[1], "296120803,Electron,,群主,男,17,2024-10-01,2024-10-01,1,0,潜水,663117283,测试群");
  assert.equal(lines[2], '2443637664,"𓉈","卡,片",成员,女,9,2024-10-01,2024-10-01,2,5,冒泡,663117283,测试群');
});

test("getGroupList POST URL 与方法体", async () => {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, opts });
    return { json: async () => ({ ec: 0, create: [], manage: [], join: [{ gc: 1, gn: "x", owner: 2 }] }) };
  };
  try {
    const resp = await core.getGroupList("12345");
    assert.equal(resp.join.length, 1);
    assert.ok(calls[0].url.includes("/cgi-bin/qun_mgr/get_group_list?bkn=12345"));
    assert.equal(calls[0].opts.method, "POST");
    assert.equal(calls[0].opts.body, "bkn=12345");
    assert.equal(calls[0].opts.credentials, "include");
  } finally {
    delete global.fetch;
  }
});

test("getMembers 携带分页参数", async () => {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push(opts.body);
    return { json: async () => ({ ec: 0, count: 1, mems: [] }) };
  };
  try {
    await core.getMembers("54321", 756900261, 10, 209);
    const params = new URLSearchParams(calls[0]);
    assert.equal(params.get("st"), "10");
    assert.equal(params.get("end"), "209");
    assert.equal(params.get("sort"), "1");
    assert.equal(params.get("gc"), "756900261");
    assert.equal(params.get("group_id"), "756900261");
    assert.equal(params.get("bkn"), "54321");
  } finally {
    delete global.fetch;
  }
});
```

**运行：**
```bash
cd /sessions/dazzling-busy-einstein/mnt/QQ群管理/qun_export && node --test test/
```
预期：10 个测试全部通过。

**提交：** `git add -A && git commit -m "test: core unit tests (bkn/csv/api)"`

---

## Task 5 — ui.js：浮动面板

**Files:** `src/ui.js`

**接口（`window.QEX.ui`）：**
- `init(handlers)`，`handlers = { onRefresh, onExportOne(group), onExportAll, onCancel }`
- `setGroups({create, manage, join})`
- `setStatus(text, isError?)`
- `setProgress(pct, text?)`
- `setExporting(on)` — 切换"取消"按钮与禁用导出按钮

**步骤：** 写完整 `src/ui.js`：

```js
/* qun_export UI — 浮动面板（浏览器） */
(function () {
  "use strict";
  const core = window.QEX.core;

  const SECTIONS = [
    { key: "create", label: "我创建的" },
    { key: "manage", label: "我管理的" },
    { key: "join", label: "我加入的" },
  ];

  let groups = { create: [], manage: [], join: [] };
  let filter = "";
  let collapsed = { create: false, manage: false, join: false };
  const countCache = new Map();

  let panel, listEl, searchEl, statusEl, progressWrap, progressBar, progressText, cancelBtn, fab, allBtn, refreshBtn;
  let handlers = {};

  function el(tag, cls, text, attrs) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  const CSS = `
.qex-fab{position:fixed;right:24px;bottom:24px;z-index:99999;width:44px;height:44px;border-radius:50%;border:none;background:#2b7ef7;color:#fff;font-size:20px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)}
.qex-fab:hover{background:#1f66d6}
.qex-panel{position:fixed;right:24px;bottom:78px;z-index:99999;width:380px;max-height:70vh;display:flex;flex-direction:column;background:#fff;border:1px solid #e2e2e2;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.18);font:13px/1.6 system-ui,-apple-system,sans-serif;color:#333}
.qex-toolbar{padding:8px 10px;display:flex;gap:6px;border-bottom:1px solid #f0f0f0}
.qex-toolbar input[type=text]{flex:1;min-width:0;box-sizing:border-box;padding:5px 8px;border:1px solid #d5d5d5;border-radius:4px;font-size:13px}
.qex-scroll{overflow-y:auto;flex:1}
.qex-section-title{padding:6px 10px;background:#f5f6f7;font-weight:600;cursor:pointer;border-bottom:1px solid #eee;user-select:none}
.qex-section-title:hover{background:#eef0f2}
.qex-group{display:flex;align-items:center;gap:8px;padding:4px 10px;border-bottom:1px solid #f5f5f5}
.qex-group .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}
.qex-group .name:hover{color:#2b7ef7}
.qex-group .gc{color:#999;font-size:12px;flex-shrink:0}
.qex-group .qex-count{color:#999;font-size:12px;width:34px;text-align:right;flex-shrink:0}
.qex-group button{border:none;background:#2b7ef7;color:#fff;border-radius:4px;padding:2px 10px;cursor:pointer;font-size:12px;flex-shrink:0}
.qex-group button:hover{background:#1f66d6}
.qex-footer{padding:8px 10px;border-top:1px solid #f0f0f0}
.qex-btn{border:1px solid #d5d5d5;background:#fff;border-radius:4px;padding:4px 10px;cursor:pointer;font-size:13px}
.qex-btn-primary{background:#2b7ef7;color:#fff;border-color:#2b7ef7}
.qex-btn-primary:hover{background:#1f66d6}
.qex-btn:disabled{opacity:.6;cursor:not-allowed}
.qex-status{margin-top:6px;font-size:12px;color:#666;min-height:16px;word-break:break-all}
.qex-status.error{color:#e54545}
.qex-progress{height:8px;background:#eee;border-radius:4px;margin-top:6px;overflow:hidden}
.qex-progress-bar{height:100%;width:0;background:#2b7ef7;transition:width .2s}
.qex-empty{padding:16px;color:#999;text-align:center}
`;

  function injectStyle() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function setStatus(text, isError) {
    statusEl.textContent = text || "";
    statusEl.className = "qex-status" + (isError ? " error" : "");
  }

  function setProgress(pct, text) {
    progressWrap.style.display = "block";
    progressBar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    progressText.textContent = text || "";
  }

  function visibleGroups(key) {
    const list = groups[key] || [];
    if (!filter) return list;
    const f = filter.toLowerCase();
    return list.filter((g) => core.decodeHtml(g.gn).toLowerCase().includes(f) || String(g.gc).includes(f));
  }

  async function showCount(g) {
    if (countCache.has(g.gc)) { g._countEl.textContent = countCache.get(g.gc); return; }
    g._countEl.textContent = "…";
    try {
      const bkn = core.calcBkn(core.getSkey(document.cookie));
      const resp = await core.getMembers(bkn, g.gc, 0, 199);
      countCache.set(g.gc, resp.count != null ? resp.count : "?");
      g._countEl.textContent = countCache.get(g.gc);
    } catch {
      g._countEl.textContent = "?";
    }
  }

  function render() {
    listEl.innerHTML = "";
    const total = (groups.create || []).length + (groups.manage || []).length + (groups.join || []).length;
    if (total === 0) {
      listEl.appendChild(el("div", "qex-empty", "群列表为空，请点击「刷新」"));
      return;
    }
    for (const meta of SECTIONS) {
      const all = groups[meta.key] || [];
      const vis = visibleGroups(meta.key);
      if (all.length === 0) continue;
      const title = el("div", "qex-section-title",
        (collapsed[meta.key] ? "▶" : "▼") + " " + meta.label + " (" + all.length + ")");
      title.addEventListener("click", () => { collapsed[meta.key] = !collapsed[meta.key]; render(); });
      listEl.appendChild(title);
      if (collapsed[meta.key]) continue;
      if (vis.length === 0 && filter) {
        listEl.appendChild(el("div", "qex-empty", "无匹配群"));
        continue;
      }
      for (const g of vis) {
        const row = el("div", "qex-group");
        const name = el("span", "name", core.decodeHtml(g.gn));
        name.title = core.decodeHtml(g.gn);
        const gc = el("span", "gc", String(g.gc));
        const count = el("span", "qex-count", "…");
        g._countEl = count;
        const btn = el("button", null, "导出");
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          handlers.onExportOne(g);
        });
        name.addEventListener("click", () => showCount(g));
        row.append(name, gc, count, btn);
        listEl.appendChild(row);
      }
    }
  }

  function init(h) {
    handlers = h;
    injectStyle();

    fab = el("button", "qex-fab", "⚙");
    fab.title = "QQ群成员导出";
    fab.addEventListener("click", () => {
      const on = panel.style.display === "none";
      panel.style.display = on ? "flex" : "none";
      if (on) handlers.onRefresh && handlers.onRefresh();
    });

    panel = el("div", "qex-panel");
    panel.style.display = "none";

    const toolbar = el("div", "qex-toolbar");
    searchEl = el("input", null, null, { type: "text", placeholder: "搜索群名/群号…" });
    refreshBtn = el("button", "qex-btn", "刷新");
    searchEl.addEventListener("input", () => { filter = searchEl.value; render(); });
    refreshBtn.addEventListener("click", () => handlers.onRefresh && handlers.onRefresh());
    toolbar.append(searchEl, refreshBtn);

    listEl = el("div", "qex-scroll");

    const footer = el("div", "qex-footer");
    allBtn = el("button", "qex-btn qex-btn-primary", "一键导出全部群");
    cancelBtn = el("button", "qex-btn", "取消");
    cancelBtn.style.display = "none";
    statusEl = el("div", "qex-status");
    progressWrap = el("div", "qex-progress");
    progressWrap.style.display = "none";
    progressBar = el("div", "qex-progress-bar");
    progressText = el("div", "qex-status");
    progressWrap.appendChild(progressBar);

    allBtn.addEventListener("click", () => handlers.onExportAll && handlers.onExportAll());
    cancelBtn.addEventListener("click", () => handlers.onCancel && handlers.onCancel());

    footer.append(allBtn, cancelBtn, statusEl, progressWrap, progressText);
    panel.append(toolbar, listEl, footer);
    document.body.appendChild(fab);
    document.body.appendChild(panel);
  }

  function setGroups(g) { groups = g; countCache.clear(); render(); }

  function setExporting(on) {
    cancelBtn.style.display = on ? "inline-block" : "none";
    [allBtn, refreshBtn].forEach((b) => { b.disabled = on; });
    document.querySelectorAll(".qex-group button").forEach((b) => { b.disabled = on; });
  }

  window.QEX = window.QEX || {};
  window.QEX.ui = { init, setGroups, setStatus, setProgress, setExporting, render };
})();
```

**验证：** `node --check src/ui.js` 无报错（注意：`window`/`document` 在 `--check` 仅做语法解析，不会执行）。

**提交：** `git add -A && git commit -m "ui: floating panel with search/sections/export buttons"`

---

## Task 6 — main.js：导出编排与 boot

**Files:** `src/main.js`

**接口（`window.QEX.main`）：**
- `getBkn() → string`（无 skey 时抛错）
- `loadGroups() → Promise<{create, manage, join}>`
- `exportOne(group) → Promise<number>`（返回成员数）
- `exportAll(orderList, callbacks) → Promise<{done, total, failures, canceled}>`
- `cancel()` — 置取消标志

**步骤：** 写完整 `src/main.js`：

```js
/* qun_export main — 导出编排 + boot 接线（浏览器） */
(function () {
  "use strict";
  const core = window.QEX.core;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let cancelRequested = false;

  async function retry(fn, tries = 3) {
    for (let i = 0; i < tries; i++) {
      try {
        return await fn();
      } catch (e) {
        if (i === tries - 1) throw e;
        await sleep(600 * Math.pow(2, i));
      }
    }
  }

  function getBkn() {
    const skey = core.getSkey(document.cookie);
    if (!skey) throw new Error("未登录或登录已过期，请刷新页面重登");
    return core.calcBkn(skey);
  }

  async function loadGroups() {
    const bkn = getBkn();
    const resp = await core.getGroupList(bkn);
    if (resp.ec !== 0) throw new Error("获取群列表失败: " + (resp.em || resp.ec));
    return { create: resp.create || [], manage: resp.manage || [], join: resp.join || [] };
  }

  async function fetchAllMembers(bkn, gc, onProgress) {
    const first = await retry(() => core.getMembers(bkn, gc, 0, 199));
    if (first.ec !== 0) throw new Error("接口错误: " + (first.em || first.ec));
    const count = first.count || 0;
    const members = [...(first.mems || [])];
    const levelname = first.levelname || null;
    let st = 200;
    while (st < count) {
      if (cancelRequested) throw new Error("已取消");
      await sleep(400);
      const resp = await retry(() => core.getMembers(bkn, gc, st, st + 199));
      if (resp.ec !== 0) throw new Error("接口错误: " + (resp.em || resp.ec));
      members.push(...(resp.mems || []));
      st += 200;
      if (onProgress) onProgress(members.length, count);
    }
    return { members, levelname };
  }

  function download(filename, content) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const finish = (ok) => { URL.revokeObjectURL(url); ok ? resolve() : reject(new Error("下载失败")); };
      try {
        GM_download({
          url: url,
          name: filename,
          saveAs: false,
          onload: () => finish(true),
          onerror: () => finish(false),
        });
      } catch (e) {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        resolve();
      }
    });
  }

  async function exportOne(group) {
    const bkn = getBkn();
    const { members, levelname } = await fetchAllMembers(bkn, group.gc, null);
    const csv = core.buildCsv(members, levelname, group.gc, group.gn);
    await download(core.cleanFileName(group.gn) + "_" + group.gc + ".csv", csv);
    return members.length;
  }

  async function exportAll(orderList, callbacks) {
    cancelRequested = false;
    let done = 0;
    const failures = [];
    const total = orderList.length;
    if (callbacks.onStart) callbacks.onStart(total);
    for (const g of orderList) {
      if (cancelRequested) {
        if (callbacks.onCanceled) callbacks.onCanceled(done, total);
        return { done, total, failures, canceled: true };
      }
      if (callbacks.onGroupStart) callbacks.onGroupStart(g, done, total);
      try {
        const n = await exportOne(g);
        done++;
        if (callbacks.onGroupDone) callbacks.onGroupDone(g, n, done, total);
      } catch (e) {
        if (e.message === "已取消") {
          if (callbacks.onCanceled) callbacks.onCanceled(done, total);
          return { done, total, failures, canceled: true };
        }
        failures.push({ gc: g.gc, gn: g.gn, reason: e.message });
        if (callbacks.onGroupFail) callbacks.onGroupFail(g, e.message, done, total);
      }
      await sleep(500);
    }
    if (callbacks.onFinish) callbacks.onFinish(done, total, failures);
    return { done, total, failures, canceled: false };
  }

  /* ---------- boot：接线 ui 与 main ---------- */
  function buildOrderList() {
    return loadGroups().then((g) => [...(g.create || []), ...(g.manage || []), ...(g.join || [])]);
  }

  function boot() {
    const ui = window.QEX.ui;
    ui.init({
      onRefresh: async () => {
        ui.setStatus("加载群列表…");
        try {
          const g = await loadGroups();
          ui.setGroups(g);
          const total = g.create.length + g.manage.length + g.join.length;
          ui.setStatus("共 " + total + " 个群（创建 " + g.create.length + " / 管理 " + g.manage.length + " / 加入 " + g.join.length + "）");
        } catch (e) {
          ui.setStatus(e.message, true);
        }
      },
      onExportOne: async (group) => {
        ui.setExporting(true);
        ui.setStatus("正在导出 " + core.decodeHtml(group.gn) + " …");
        try {
          const n = await exportOne(group);
          ui.setStatus("已导出 " + n + " 条： " + core.decodeHtml(group.gn));
        } catch (e) {
          ui.setStatus(e.message, true);
        } finally {
          ui.setExporting(false);
        }
      },
      onExportAll: async () => {
        ui.setExporting(true);
        ui.setStatus("正在获取群列表…");
        try {
          const orderList = await buildOrderList();
          ui.setProgress(0, "0/" + orderList.length);
          await exportAll(orderList, {
            onGroupDone: (g, n, done, total) =>
              ui.setProgress(Math.round((done / total) * 100), done + "/" + total + " 群"),
            onGroupFail: () => { /* 继续下一个 */ },
            onCanceled: (done, total) => ui.setProgress(0, "已取消：" + done + "/" + total),
            onFinish: (done, total, failures) => {
              const fmsg = failures.length ? "，失败 " + failures.length + " 群：" + failures.map((f) => f.gn).join("、").slice(0, 80) : "";
              ui.setProgress(100, "完成：" + done + "/" + total + fmsg);
            },
          });
        } catch (e) {
          ui.setStatus(e.message, true);
        } finally {
          ui.setExporting(false);
        }
      },
      onCancel: () => {
        window.QEX.main.cancel();
        ui.setStatus("正在取消…");
      },
    });
    ui.setStatus("点击右下角 ⚙ 打开面板");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.QEX = window.QEX || {};
  window.QEX.main = { getBkn, loadGroups, exportOne, exportAll, cancel: () => { cancelRequested = true; } };
})();
```

**验证：** `node --check src/main.js` 无报错。

**提交：** `git add -A && git commit -m "main: orchestration (fetch all pages, download, boot wiring)"`

---

## Task 7 — 组装交付物 + 语法校验

**Files:** `dist/qun_export.user.js`（由 build.js 生成）

**步骤：**

1. 构建：
   ```bash
   cd /sessions/dazzling-busy-einstein/mnt/QQ群管理/qun_export && node build.js
   ```

2. 语法校验整个 bundle（header 是注释，可被 node 解析）：
   ```bash
   node --check dist/qun_export.user.js
   ```
   预期无输出（通过）。

3. 断言 bundle 包含所有模块与元数据：
   ```bash
   grep -c "==UserScript==" dist/qun_export.user.js
   grep -o "window.QEX.ui" dist/qun_export.user.js
   grep -o "window.QEX.main" dist/qun_export.user.js
   grep -o "get_group_list" dist/qun_export.user.js
   grep -o "search_group_members" dist/qun_export.user.js
   ```
   每个至少命中 1 次。

4. 再次跑全量测试确认未破坏：
   ```bash
   node --test test/
   ```

**提交：** `git add -A && git commit -m "build: assemble dist/qun_export.user.js"`

---

## Task 8 — 浏览器手工验证清单 + 交付

**Files:** `dist/qun_export.user.js`（交付物，复制到 `D:\QQ群管理\qun_export.user.js` 便于用户取用）

**步骤：**

1. 把 `dist/qun_export.user.js` 复制到 `D:\QQ群管理\qun_export.user.js`。

2. 向用户提供以下手工验证清单：
   - [ ] 安装 Tampermonkey → 导入 `qun_export.user.js`
   - [ ] 打开 https://qun.qq.com/#/member-manage/base-manage ，确认**未被重定向到 #/mobile**
   - [ ] 点击右下角 ⚙ → 面板出现，三分类各显示群数
   - [ ] 搜索框输入关键词（如 "SCU"）→ 列表即时过滤
   - [ ] 点击某群群名 → 右侧显示成员数；点击"导出"→ 下载该群 CSV，用 Excel 打开，中文正常、字段完整
   - [ ] 点击"一键导出全部群"→ 进度条推进，逐群下载 CSV；点"取消"→ 停止且已下载文件保留
   - [ ] 单群导出 200+ 人群 → 验证翻页拉取正确（CSV 行数 == 群成员数）

**提交：** `git add -A && git commit -m "deliver: copy dist to D:/QQ群管理/qun_export.user.js"`

---

## Self-Review 结论（写计划时已自查）

- **Spec 覆盖**：Task 2 覆盖"桌面版强制"；Task 3/4 覆盖 bkn/接口/CSV；Task 5/6 覆盖"面板三分类+搜索+单群导出+一键全导出（每群一个CSV）+进度+取消"；全部 spec 需求有对应任务。
- **占位符扫描**：无 TODO/TBD；每个文件均给出完整代码。
- **类型一致性**：`QEX.core.{calcBkn,getSkey,decodeHtml,cleanFileName,csvEscape,formatDate,buildCsv,getGroupList,getMembers}` 与 `QEX.ui.{init,setGroups,setStatus,setProgress,setExporting}`、`QEX.main.{getBkn,loadGroups,exportOne,exportAll,cancel}` 在各任务间签名一致。
