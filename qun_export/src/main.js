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
