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
    return /[",\r\n\uD800-\uDFFF]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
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

// placeholder

// placeholder