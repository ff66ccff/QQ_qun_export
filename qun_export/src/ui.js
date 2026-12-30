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
