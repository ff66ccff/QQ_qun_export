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
