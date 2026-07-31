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
    return /[",\r\n\uD800-\uDFFF]/.test(s) || /^[=+\-@\t\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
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
    return "﻿" + lines.join("\r\n");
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
  let exporting = false;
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
    if (!statusEl) return;
    statusEl.textContent = text || "";
    statusEl.className = "qex-status" + (isError ? " error" : "");
  }

  function setProgress(pct, text) {
    if (!progressWrap) return;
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
      const resp = await core.getMembers(bkn, g.gc, 0, 39);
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
        (collapsed[meta.key] ? "▶" : "▼") + " " + meta.label + " (" + (filter ? vis.length + "/" + all.length : all.length) + ")");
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
        if (exporting) btn.disabled = true;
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
    exporting = on;
    cancelBtn.style.display = on ? "inline-block" : "none";
    [allBtn, refreshBtn].forEach((b) => { b.disabled = on; });
    document.querySelectorAll(".qex-group button").forEach((b) => { b.disabled = on; });
  }

  window.QEX = window.QEX || {};
  window.QEX.ui = { init, setGroups, setStatus, setProgress, setExporting, render };
})();

/* qun_export main — 导出编排 + boot 接线（浏览器） */
(function () {
  "use strict";
  const core = window.QEX.core;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let cancelRequested = false;

  async function retry(fn, tries = 3) {
    for (let i = 0; i < tries; i++) {
      if (cancelRequested) throw new Error("已取消");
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
    // 注意：QQ 接口单次窗口上限约为 41 条（实测 end-st ≤ 40 正常，≥44 返回空）。
    // 使用安全窗口 40 条分页，避免整页空数据。
    const PAGE = 40;
    const first = await retry(() => core.getMembers(bkn, gc, 0, PAGE - 1));
    if (first.ec !== 0) throw new Error("接口错误: " + (first.em || first.ec));
    const count = first.count || 0;
    const members = [...(first.mems || [])];
    const levelname = first.levelname || null;
    let st = PAGE;
    while (st < count) {
      if (cancelRequested) throw new Error("已取消");
      await sleep(400);
      if (cancelRequested) throw new Error("已取消");
      const end = Math.min(st + PAGE - 1, count - 1);
      const resp = await retry(() => core.getMembers(bkn, gc, st, end));
      if (resp.ec !== 0) throw new Error("接口错误: " + (resp.em || resp.ec));
      members.push(...(resp.mems || []));
      st += PAGE;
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