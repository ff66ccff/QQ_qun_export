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
