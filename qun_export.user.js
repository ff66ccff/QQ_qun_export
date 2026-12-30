// ==UserScript==
// @name         群成员导出助手 (QQ群管理)
// @namespace    qun-export
// @version      1.0.1
// @description  在 qun.qq.com 成员管理页提供面板，列出全部群（我创建的/我管理的/我加入的），搜索并按群导出成员 CSV；支持一键导出全部群（每群一个 CSV）
// @author       66ccff
// @match        https://qun.qq.com/*
// @run-at       document-start
// @grant        GM_download
// @user-agent   Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36
// ==/UserScript==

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

  function requireBkn(cookieStr) {
    const skey = getSkey(cookieStr);
    if (!skey) throw new Error("未登录或登录已过期，请刷新页面重登");
    return calcBkn(skey);
  }

  /* ---------- 文本 ---------- */
  const ENTITIES = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

  function decodeHtml(str) {
    // 群名是文本，只解码一层实体，不把原始内容交给 HTML 解析器。
    return String(str ?? "").replace(/&(nbsp|amp|lt|gt|quot|apos|#\d+|#[xX][\da-fA-F]+);/g, (match, key) => {
      if (key[0] !== "#") return ENTITIES[key];
      const code = Number(key.slice(1).replace(/^[xX]/, "0x"));
      if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
      return String.fromCodePoint(code);
    });
  }

  function cleanFileName(name) {
    return decodeHtml(name)
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60)
      .replace(/[\uD800-\uDBFF]$/, "") || "群";
  }

  function csvEscape(value) {
    const s = value == null ? "" : String(value);
    return /[",\r\n\uD800-\uDFFF]/.test(s) || /^[=+\-@\t\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function csvCell(value) {
    // CSV 双引号只限定字段边界。可能被表格应用当成公式的文本另加单引号。
    if (typeof value === "string" && (/^[\t\r\n]/.test(value) || /^[\s\x00-\x1f]*[=+\-@＝＋－＠]/.test(value))) {
      return csvEscape("'" + value);
    }
    return csvEscape(value);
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
      Object.hasOwn(ROLE_MAP, m.role) ? ROLE_MAP[m.role] : m.role,
      Object.hasOwn(GENDER_MAP, g) ? GENDER_MAP[g] : m.g,
      m.qage,
      formatDate(m.join_time),
      formatDate(m.last_speak_time),
      level,
      m.lv ? m.lv.point : "",
      levelname && level != null && Object.hasOwn(levelname, level) ? levelname[level] : "",
      gc,
      gn,
    ];
  }

  function buildCsv(members, levelname, gc, gn) {
    const lines = [HEADERS.map(csvEscape).join(",")];
    for (const m of members || []) {
      lines.push(memberToRow(m, levelname, gc, gn).map(csvCell).join(","));
    }
    return "\uFEFF" + lines.join("\r\n");
  }

  /* ---------- API 客户端 ---------- */
  // QQ 的 st/end 均含端点。沿用已验证的 40 条窗口，人数查询也用同一大小。
  const PAGE_SIZE = 40;

  function memberCount(resp) {
    const raw = resp.count;
    const count = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("成员总数无效，请刷新后重试");
    return count;
  }

  class RequestError extends Error {
    constructor(message, retryable) {
      super(message);
      this.retryable = retryable;
    }
  }

  async function apiPost(method, params, signal) {
    if (signal?.aborted) throw new Error("已取消");
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, 20000);
    try {
      const query = new URLSearchParams({ bkn: params.bkn, ts: Date.now() });
      const response = await fetch("https://qun.qq.com/cgi-bin/qun_mgr/" + method + "?" + query, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(params).toString(),
        credentials: "include",
        redirect: "error",
        signal: controller.signal,
      });
      if (response.ok === false) {
        const status = response.status;
        throw new RequestError("请求失败（HTTP " + status + "）", status === 408 || status === 429 || status >= 500);
      }
      return await response.json();
    } catch (error) {
      if (signal?.aborted) throw new Error("已取消");
      if (controller.signal.aborted) throw new RequestError("请求超时，请稍后重试", true);
      if (error instanceof RequestError) throw error;
      if (error?.name === "SyntaxError") throw new RequestError("接口未返回有效 JSON，请检查登录状态", false);
      throw new RequestError("网络请求失败，请检查连接", true);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  function getGroupList(bkn, signal = undefined) {
    return apiPost("get_group_list", { bkn }, signal);
  }

  function getMembers(bkn, gc, st, end, signal = undefined) {
    return apiPost("search_group_members", { st, end, sort: 1, gc, group_id: gc, bkn }, signal);
  }

  return { calcBkn, getSkey, requireBkn, decodeHtml, cleanFileName, csvEscape, formatDate, buildCsv,
    getGroupList, getMembers, memberCount, PAGE_SIZE, HEADERS };
});

/* qun_export UI — 浮动面板（浏览器） */
(function () {
  "use strict";
  const core = window.QEX.core;

  const SECTIONS = [
    { key: "create", label: "我创建的" },
    { key: "manage", label: "我管理的" },
    { key: "join", label: "我加入的" },
  ];

  const groups = {};
  let filter = "";
  const collapsed = { create: false, manage: false, join: false };
  let exporting = false;
  let countRequests = new AbortController();

  let panel, listEl, searchEl, statusEl, progressWrap, progressBar, progressText, cancelBtn, fab, allBtn, refreshBtn;
  let handlers = {};

  function el(tag, cls, text, attrs) {
    const e = document.createElement(tag);
    if (tag === "button") e.type = "button";
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  const CSS = `
.qex-fab{position:fixed;right:24px;bottom:24px;z-index:99999;width:44px;height:44px;border-radius:50%;border:none;background:#1f66d6;color:#fff;font-size:20px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)}
.qex-fab:hover{background:#1854b1}
.qex-panel{position:fixed;right:24px;bottom:78px;z-index:99999;width:380px;max-width:calc(100vw - 32px);max-height:70vh;display:flex;flex-direction:column;background:#fff;border:1px solid #e2e2e2;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.18);font:13px/1.6 system-ui,-apple-system,sans-serif;color:#333}
.qex-toolbar{padding:8px 10px;display:flex;gap:6px;border-bottom:1px solid #f0f0f0}
.qex-toolbar input[type=text]{flex:1;min-width:0;box-sizing:border-box;padding:5px 8px;border:1px solid #d5d5d5;border-radius:4px;font-size:13px}
.qex-scroll{overflow-y:auto;flex:1}
.qex-section-title,.qex-group .name{font:inherit;text-align:left;color:inherit;border:0;cursor:pointer}
.qex-section-title{width:100%;padding:6px 10px;background:#f5f6f7;font-weight:600;border-bottom:1px solid #eee;user-select:none}
.qex-section-title:hover{background:#eef0f2}
.qex-group{display:flex;align-items:center;gap:8px;padding:4px 10px;border-bottom:1px solid #f5f5f5}
.qex-group .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0;background:transparent}
.qex-group .name:hover{color:#1f66d6}
.qex-group .gc,.qex-group .qex-count{color:#666;font-size:12px;flex-shrink:0}
.qex-group .qex-count{width:34px;text-align:right}
.qex-group .qex-export{border:none;background:#1f66d6;color:#fff;border-radius:4px;padding:2px 10px;cursor:pointer;font-size:12px;flex-shrink:0}
.qex-group .qex-export:hover{background:#1854b1}
.qex-footer{padding:8px 10px;border-top:1px solid #f0f0f0}
.qex-btn{border:1px solid #d5d5d5;background:#fff;border-radius:4px;padding:4px 10px;cursor:pointer;font-size:13px}
.qex-btn-primary{background:#1f66d6;color:#fff;border-color:#1f66d6}
.qex-btn-primary:hover{background:#1854b1}
.qex-panel button:disabled{opacity:.6;cursor:not-allowed}
.qex-status{margin-top:6px;font-size:12px;color:#666;min-height:16px;word-break:break-all}
.qex-status.error{color:#b32020}
.qex-progress{height:8px;background:#eee;border-radius:4px;margin-top:6px;overflow:hidden}
.qex-progress-bar{height:100%;width:0;background:#2b7ef7;transition:width .2s}
.qex-empty{padding:16px;color:#666;text-align:center}
.qex-panel :focus-visible,.qex-fab:focus-visible{outline:2px solid #144ca3;outline-offset:-2px}
`;

  function injectStyle() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function setStatus(text, isError) {
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.className = "qex-status" + (isError ? " error" : "");
  }

  function setProgress(pct, text) {
    if (!progressWrap) return;
    progressWrap.style.display = pct == null ? "none" : "block";
    const percent = Math.max(0, Math.min(100, pct));
    progressBar.style.width = percent + "%";
    progressWrap.setAttribute("aria-valuenow", Math.round(percent));
    progressText.textContent = text || "";
  }

  function makeRow(group) {
    const label = core.decodeHtml(group.gn);
    const row = el("div", "qex-group");
    const name = el("button", "name", label, { "aria-label": "查看人数 " + label });
    name.title = label + "（点击查看人数）";
    const gc = el("span", "gc", String(group.gc));
    const count = el("span", "qex-count", "…", { "aria-live": "polite" });
    const btn = el("button", "qex-export", "导出", { "aria-label": "导出 " + label });
    btn.addEventListener("click", () => handlers.onExportOne(group));
    let requested = false;
    name.addEventListener("click", async () => {
      if (requested) return;
      requested = true;
      count.textContent = "…";
      const { signal } = countRequests;
      try {
        const bkn = core.requireBkn(document.cookie);
        const resp = await core.getMembers(bkn, group.gc, 0, core.PAGE_SIZE - 1, signal);
        if (resp?.ec !== 0) throw new Error("获取人数失败");
        count.textContent = core.memberCount(resp);
      } catch {
        requested = false;
        count.textContent = "?";
      }
    });
    row.append(name, gc, count, btn);
    return { row, name, btn, searchName: label.toLowerCase(), id: String(group.gc) };
  }

  function render() {
    const fragment = document.createDocumentFragment();
    for (const { key, label } of SECTIONS) {
      const all = groups[key] || [];
      if (all.length === 0) continue;
      const vis = filter ? all.filter(g => g.searchName.includes(filter) || g.id.includes(filter)) : all;
      const amount = filter ? vis.length + "/" + all.length : all.length;
      const title = el("button", "qex-section-title",
        (collapsed[key] ? "▶" : "▼") + " " + label + " (" + amount + ")",
        { "aria-expanded": !collapsed[key], "data-section": key });
      title.addEventListener("click", () => {
        collapsed[key] = !collapsed[key];
        render();
        listEl.querySelector('[data-section="' + key + '"]').focus({ preventScroll: true });
      });
      fragment.appendChild(title);
      if (collapsed[key]) continue;
      if (vis.length === 0 && filter) {
        fragment.appendChild(el("div", "qex-empty", "无匹配群"));
        continue;
      }
      for (const g of vis) {
        g.name.disabled = g.btn.disabled = exporting;
        fragment.appendChild(g.row);
      }
    }
    if (!fragment.childElementCount) fragment.appendChild(el("div", "qex-empty", "群列表为空，请点击「刷新」"));
    listEl.replaceChildren(fragment);
  }

  function init(h) {
    handlers = h;
    injectStyle();

    fab = el("button", "qex-fab", "⚙", { "aria-label": "QQ群成员导出", "aria-expanded": false });
    fab.title = "QQ群成员导出";
    fab.addEventListener("click", () => {
      const on = panel.style.display === "none";
      panel.style.display = on ? "flex" : "none";
      fab.setAttribute("aria-expanded", on);
      if (on) {
        searchEl.focus();
        if (!exporting) handlers.onRefresh?.();
      } else {
        fab.focus();
      }
    });

    panel = el("div", "qex-panel", null, { role: "region", "aria-label": "QQ群成员导出" });
    panel.style.display = "none";
    panel.addEventListener("keydown", event => {
      if (event.key === "Escape") fab.click();
    });

    const toolbar = el("div", "qex-toolbar");
    searchEl = el("input", null, null, { type: "text", placeholder: "搜索群名/群号…", "aria-label": "搜索群名或群号" });
    refreshBtn = el("button", "qex-btn", "刷新");
    searchEl.addEventListener("input", () => { filter = searchEl.value.toLowerCase(); render(); });
    refreshBtn.addEventListener("click", () => handlers.onRefresh && handlers.onRefresh());
    toolbar.append(searchEl, refreshBtn);

    listEl = el("div", "qex-scroll");

    const footer = el("div", "qex-footer");
    allBtn = el("button", "qex-btn qex-btn-primary", "一键导出全部群");
    cancelBtn = el("button", "qex-btn", "取消");
    cancelBtn.style.display = "none";
    statusEl = el("div", "qex-status", null, { role: "status" });
    progressWrap = el("div", "qex-progress", null, { role: "progressbar", "aria-label": "导出进度" });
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

  function setGroups(g) {
    countRequests.abort();
    countRequests = new AbortController();
    for (const { key } of SECTIONS) groups[key] = (g[key] || []).map(makeRow);
    render();
  }

  function setExporting(on) {
    exporting = on;
    const restoreFocus = document.activeElement === cancelBtn;
    cancelBtn.style.display = on ? "inline-block" : "none";
    [allBtn, refreshBtn].forEach((b) => { b.disabled = on; });
    listEl.querySelectorAll(".qex-group button").forEach((b) => { b.disabled = on; });
    if (on) cancelBtn.focus();
    else if (restoreFocus) searchEl.focus();
  }

  window.QEX = window.QEX || {};
  window.QEX.ui = { init, setGroups, setStatus, setProgress, setExporting, render };
})();

/* qun_export main — 导出编排 + boot 接线（浏览器） */
(function () {
  "use strict";
  const core = window.QEX.core;
  const exportsInFlight = new Set();

  // 每次导出拥有独立的取消信号，批量任务从加载群列表开始共用一个信号。
  async function runExport(work) {
    const controller = new AbortController();
    exportsInFlight.add(controller);
    try {
      return await work(controller.signal);
    } finally {
      exportsInFlight.delete(controller);
    }
  }

  function cancel() {
    for (const controller of exportsInFlight) controller.abort();
  }

  function checkCanceled(signal) {
    if (signal.aborted) throw new Error("已取消");
  }

  // 取消会提前唤醒等待，循环在发起下一次请求前检查 signal。
  async function sleep(ms, signal) {
    if (signal.aborted) return;
    return new Promise(resolve => {
      const timer = setTimeout(wake, ms);
      function wake() {
        clearTimeout(timer);
        signal.removeEventListener("abort", wake);
        resolve();
      }
      signal.addEventListener("abort", wake, { once: true });
    });
  }

  function getBkn() {
    return core.requireBkn(document.cookie);
  }

  function checkResponse(resp, label) {
    if (resp?.ec === 0) return;
    // 服务端原始报文和请求 URL 可能含有账号信息。
    const code = Number.isInteger(resp?.ec) ? "（错误码 " + resp.ec + "）" : "（响应异常）";
    throw new Error(label + code + "，请检查登录状态和权限");
  }

  function validId(value) {
    return (Number.isSafeInteger(value) && value > 0) || (typeof value === "string" && /^[1-9]\d*$/.test(value));
  }

  async function loadGroups(signal = undefined) {
    const resp = await core.getGroupList(getBkn(), signal);
    checkResponse(resp, "获取群列表失败");
    const create = resp.create ?? [];
    const manage = resp.manage ?? [];
    const join = resp.join ?? [];
    for (const list of [create, manage, join]) {
      if (!Array.isArray(list) || list.some(g => !validId(g?.gc))) throw new Error("群列表格式异常");
    }
    return { create, manage, join };
  }

  async function fetchPage(bkn, gc, st, end, signal) {
    for (let attempt = 0; ; attempt++) {
      checkCanceled(signal);
      try {
        const page = await core.getMembers(bkn, gc, st, end, signal);
        checkCanceled(signal);
        checkResponse(page, "获取群成员失败");
        return page;
      } catch (error) {
        if (!error.retryable || attempt >= 2) throw error;
        await sleep(600 * 2 ** attempt, signal);
      }
    }
  }

  async function fetchAllMembers(gc, signal, onProgress) {
    const bkn = getBkn();
    const members = [];
    const seen = new Set();
    let total, levelname;
    do {
      const st = members.length;
      const end = Math.min(st + core.PAGE_SIZE, total ?? core.PAGE_SIZE) - 1;
      if (st > 0) await sleep(400, signal);
      const page = await fetchPage(bkn, gc, st, end, signal);
      if (st === 0) {
        total = core.memberCount(page);
        levelname = page.levelname;
      } else if (page.count != null && core.memberCount(page) !== total) {
        throw new Error("群人数已变化，请重新导出");
      }

      const rows = page.mems ?? (total === 0 ? [] : null);
      if (!Array.isArray(rows) || rows.length !== Math.min(core.PAGE_SIZE, total - st)) {
        throw new Error("成员列表不完整，已停止下载，请重新导出");
      }
      for (const member of rows) {
        if (!validId(member?.uin) || seen.has(String(member.uin))) {
          throw new Error("成员 QQ 号缺失、无效或重复，请重新导出");
        }
        seen.add(String(member.uin));
        members.push(member);
      }
      onProgress?.(members.length, total);
    } while (members.length < total);
    return { members, levelname };
  }

  function download(filename, content, signal) {
    checkCanceled(signal);
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
      let handle, settled = false;
      const timer = setTimeout(() => stop("下载超时，请检查浏览器下载记录"), 60000);
      signal.addEventListener("abort", abort, { once: true });

      function finish(error, delayed = false) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        const release = () => URL.revokeObjectURL(url);
        if (delayed) setTimeout(release, 10000);
        else release();
        if (error) reject(new Error(error));
        else resolve();
      }

      function stop(message) {
        finish(message);
        try { handle?.abort?.(); } catch { /* 下载管理器可能已结束 */ }
      }
      function abort() { stop("已取消"); }

      try {
        handle = GM_download({
          url, name: filename, saveAs: false,
          onload: () => finish(),
          onerror: () => finish("下载失败，请检查下载权限"),
          ontimeout: () => finish("下载超时，请检查浏览器下载记录"),
        });
      } catch {
        // 没有 GM_download 时沿用原生下载；点击后留出浏览器读取 Blob 的时间。
        if (settled) return;
        const a = document.createElement("a");
        try {
          a.href = url;
          a.download = filename;
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          finish(null, true);
        } catch {
          finish("下载失败，请检查浏览器设置");
        } finally {
          a.remove();
        }
      }
    });
  }

  async function exportGroup(group, signal, onProgress) {
    if (!validId(group?.gc)) throw new Error("群号无效");
    const { members, levelname } = await fetchAllMembers(group.gc, signal, onProgress);
    checkCanceled(signal);
    const csv = core.buildCsv(members, levelname, group.gc, group.gn);
    await download(core.cleanFileName(group.gn) + "_" + group.gc + ".csv", csv, signal);
    return members.length;
  }

  function exportOne(group) {
    return runExport(signal => exportGroup(group, signal));
  }

  async function exportGroups(orderList, callbacks, signal) {
    let done = 0;
    const failures = [];
    const total = orderList.length;
    callbacks.onStart?.(total);
    for (const [index, group] of orderList.entries()) {
      if (index > 0) await sleep(500, signal);
      if (signal.aborted) break;
      callbacks.onGroupStart?.(group, done, total);
      let count;
      try {
        count = await exportGroup(group, signal);
      } catch (error) {
        if (signal.aborted) break;
        failures.push({ gc: group?.gc, gn: group?.gn, reason: error.message });
        callbacks.onGroupFail?.(group, error.message, done, total);
        continue;
      }
      done++;
      callbacks.onGroupDone?.(group, count, done, total);
    }
    const canceled = signal.aborted;
    if (canceled) callbacks.onCanceled?.(done, total);
    else callbacks.onFinish?.(done, total, failures);
    return { done, total, failures, canceled };
  }

  function exportAll(orderList, callbacks) {
    return runExport(signal => exportGroups(orderList, callbacks ?? {}, signal));
  }

  function boot() {
    const ui = window.QEX.ui;
    let refresh;

    async function onRefresh() {
      refresh?.abort();
      const request = new AbortController();
      refresh = request;
      ui.setProgress(null);
      ui.setStatus("加载群列表…");
      try {
        const groups = await loadGroups(request.signal);
        if (request.signal.aborted) return;
        ui.setGroups(groups);
        const { create, manage, join } = groups;
        const total = create.length + manage.length + join.length;
        ui.setStatus("共 " + total + " 个群（创建 " + create.length + " / 管理 " + manage.length + " / 加入 " + join.length + "）");
      } catch (error) {
        if (request.signal.aborted) return;
        ui.setGroups({ create: [], manage: [], join: [] });
        ui.setStatus(error.message, true);
      }
    }

    async function showExport(work) {
      refresh?.abort();
      ui.setExporting(true);
      ui.setProgress(null);
      try {
        await runExport(work);
      } catch (error) {
        ui.setProgress(null);
        ui.setStatus(error.message, error.message !== "已取消");
      } finally {
        ui.setExporting(false);
      }
    }

    async function showBatch(signal) {
      ui.setStatus("正在获取群列表…");
      const groups = await loadGroups(signal);
      checkCanceled(signal);
      const { create, manage, join } = groups;
      const list = [...create, ...manage, ...join];
      ui.setGroups(groups);
      let processed = 0;
      ui.setProgress(0, "0/" + list.length + " 群");
      const result = await exportGroups(list, {
        onGroupStart: group => ui.setStatus("正在导出 " + core.decodeHtml(group.gn) + " …"),
        onGroupDone: update,
        onGroupFail: update,
      }, signal);

      function update() {
        processed++;
        ui.setProgress(100 * processed / list.length, processed + "/" + list.length + " 群");
      }

      const { done, total, failures, canceled } = result;
      const summary = (canceled ? "已取消" : "完成") + "，成功 " + done + "/" + total + " 群";
      if (failures.length) {
        const names = failures.map(f => core.decodeHtml(f.gn)).join("、").slice(0, 80);
        ui.setStatus(summary + "，失败 " + failures.length + " 群（" + names + "）。首个原因：" + failures[0].reason, true);
      } else {
        ui.setStatus(summary);
      }
      ui.setProgress(canceled ? null : 100, "");
    }

    ui.init({
      onRefresh,
      onExportOne: group => showExport(async signal => {
        const name = core.decodeHtml(group.gn);
        ui.setStatus("正在导出 " + name + " …");
        const count = await exportGroup(group, signal, (n, total) =>
          ui.setProgress(total ? 100 * n / total : 100, n + "/" + total + " 人"));
        ui.setStatus("已导出 " + count + " 条：" + name);
      }),
      onExportAll: () => showExport(showBatch),
      onCancel: cancel,
    });
    ui.setStatus("点击右下角 ⚙ 打开面板");
  }

  window.QEX.main = { getBkn, loadGroups, exportOne, exportAll, cancel };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
