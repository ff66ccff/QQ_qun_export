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
