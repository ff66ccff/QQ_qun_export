/* 用真实 core/main 运行离线导出，模拟网站、时钟、下载管理器和 UI 接口。 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const group = { gc: 101, gn: "A&amp;B/群" };
const flush = () => new Promise(resolve => setImmediate(resolve));
const json = data => ({ ok: true, json: async () => data });
const page = (count, st = 0) => ({
  ec: 0, count,
  mems: Array.from({ length: Math.min(40, count - st) }, (_, i) => ({ uin: st + i + 1, nick: "成员" })),
});

function fixture(respond = () => page(1)) {
  const calls = [], files = [], released = [], timers = new Set();
  const ui = {
    init(handlers) { Object.assign(this, handlers); },
    setStatus(text) { this.status = text; },
    setGroups(groups) { this.groups = groups; },
    setExporting(value) { this.busy = value; },
    setProgress(pct) { this.progress = pct; },
  };
  const env = {
    URLSearchParams, Blob, AbortController, QEX: { ui },
    document: { readyState: "complete", cookie: "skey=fixture" },
    setTimeout(fn, ms) {
      const timer = { fn, ms };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); },
    URL: {
      createObjectURL(blob) { env.blob = blob; return "blob:mock"; },
      revokeObjectURL(url) { released.push(url); },
    },
    GM_download({ name, onload }) { files.push({ name, blob: env.blob }); onload(); },
    async fetch(url, { body, signal }) {
      const { gc, st, end } = Object.fromEntries(new URLSearchParams(body));
      const call = { gc, st: Number(st), end: Number(end), signal };
      calls.push(call);
      return json(await respond(call));
    },
  };
  env.self = env.window = env;
  vm.createContext(env);
  for (const name of ["core.js", "main.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../src", name), "utf8"), env, { filename: name });
  }
  async function tick(ms) {
    await flush();
    const timer = [...timers].find(t => t.ms === ms);
    assert.ok(timer, "expected timer " + ms);
    timers.delete(timer);
    timer.fn();
    await flush();
  }
  return { main: env.QEX.main, env, ui, calls, files, released, timers, tick };
}

test("空群、整页、末页和 200 人以上的群使用含端点窗口，下载一次", async () => {
  for (const n of [0, 1, 40, 41, 80, 81, 203]) {
    const f = fixture(({ st }) => ({ ...page(n, st), count: String(n) }));
    const result = f.main.exportOne(group);
    for (let st = 40; st < n; st += 40) await f.tick(400);
    assert.equal(await result, n);
    const ranges = [[0, 39]];
    for (let st = 40; st < n; st += 40) ranges.push([st, Math.min(st + 39, n - 1)]);
    assert.deepEqual(f.calls.map(({ st, end }) => [st, end]), ranges);
    assert.deepEqual(f.files.map(x => x.name), ["A&B_群_101.csv"]);
    const bytes = Buffer.from(await f.files[0].blob.arrayBuffer());
    assert.equal(bytes.subarray(0, 3).toString("hex"), "efbbbf");
    assert.equal(bytes.toString().split("\r\n").length, n + 1);
    assert.deepEqual(f.released, ["blob:mock"]);
    assert.equal(f.timers.size, 0);
  }
});

test("无登录、群号或列表无效时不继续请求", async () => {
  const f = fixture(() => ({ ec: 0, join: "bad" }));
  await assert.rejects(f.main.loadGroups(), /格式异常/);
  await assert.rejects(f.main.exportOne({ gc: "../file" }), /群号/);
  f.env.document.cookie = "";
  await assert.rejects(f.main.exportOne(group), /未登录/);
  assert.throws(() => f.main.getBkn(), /未登录/);
  assert.equal(f.calls.length, 1);
  assert.equal(f.files.length, 0);
});

test("无效总数、空页、短页、人数变化或重复成员不会产出残缺文件", async () => {
  for (const count of [null, undefined, "", "1.5", -1, Infinity, "1e9", false]) {
    const f = fixture(() => ({ ...page(1), count }));
    await assert.rejects(f.main.exportOne(group), /总数无效/);
    assert.equal(f.files.length, 0);
  }
  for (const mems of [null, {}, [], [null], [{ uin: 0 }], [{ uin: 1 }, { uin: 2 }]]) {
    const f = fixture(() => ({ ec: 0, count: 1, mems }));
    await assert.rejects(f.main.exportOne(group), /不完整|QQ 号/);
    assert.equal(f.files.length, 0);
  }
  for (const last of [page(41, 41), page(42, 41), { ec: 0, count: 41, mems: [{ uin: "1" }] }]) {
    const f = fixture(({ st }) => st ? last : page(41));
    const result = assert.rejects(f.main.exportOne(group), /不完整|人数已变化|重复/);
    await f.tick(400);
    await result;
    assert.equal(f.files.length, 0);
  }
});

test("临时网络错误和 503 依次退避，最多三次尝试", async () => {
  const f = fixture();
  let attempts = 0;
  f.env.fetch = async () => {
    attempts++;
    if (attempts === 1) throw new TypeError("private-url");
    return { ok: false, status: 503 };
  };
  const result = assert.rejects(f.main.exportOne(group), /HTTP 503/);
  await f.tick(600);
  await f.tick(1200);
  await result;
  assert.equal(attempts, 3);
  assert.equal(f.timers.size, 0);
});

test("权限错误、无效 JSON 和业务错误不重试、不回显敏感原文", async () => {
  for (const response of [
    { ok: false, status: 403 },
    { ok: true, json: async () => { throw new SyntaxError("private"); } },
    json({ ec: 7, em: "private" }),
  ]) {
    const f = fixture();
    let attempts = 0;
    f.env.fetch = async () => { attempts++; return response; };
    await assert.rejects(f.main.exportOne(group), error => {
      assert.match(error.message, /403|JSON|错误码 7/);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
    assert.equal(attempts, 1);
    assert.equal(f.timers.size, 0);
  }
});

function pending({ signal }) {
  return new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
}

test("请求超时会中止底层请求；重试等待中可取消，下一次单群仍能下载", async () => {
  const f = fixture(pending);
  const result = assert.rejects(f.main.exportOne(group), /已取消/);
  await f.tick(20000);
  assert.equal(f.calls[0].signal.aborted, true);
  f.main.cancel();
  await result;
  assert.equal(f.timers.size, 0);
  assert.equal(f.files.length, 0);
  f.env.fetch = async () => json(page(1));
  assert.equal(await f.main.exportOne(group), 1);
});

test("取消覆盖批量取群列表、翻页等待、最后一页在途和群间等待", async () => {
  const list = fixture(pending);
  const task = list.ui.onExportAll();
  list.ui.onCancel();
  await task;
  assert.equal(list.ui.busy, false);
  assert.equal(list.ui.status, "已取消");
  assert.equal(list.calls.length, 1);
  for (const inFlight of [false, true]) {
    const f = fixture(call => call.st ? pending(call) : page(41));
    const result = assert.rejects(f.main.exportOne(group), /已取消/);
    if (inFlight) await f.tick(400);
    else await flush();
    f.main.cancel();
    await result;
    assert.equal(f.calls.length, inFlight ? 2 : 1);
    assert.equal(f.files.length, 0);
    assert.equal(f.timers.size, 0);
  }
  const f = fixture();
  const events = [];
  const result = f.main.exportAll([group, group], { onCanceled: (...args) => events.push(args) });
  await flush();
  f.main.cancel();
  assert.equal((await result).canceled, true);
  assert.deepEqual(events, [[1, 2]]);
  assert.equal(f.files.length, 1);
  assert.equal(f.timers.size, 0);
});

test("批量按创建、管理、加入顺序处理，单群失败继续，最终显示原因", async () => {
  const f = fixture(({ gc }) => {
    if (!gc) return { ec: 0, create: [group], manage: [{ gc: 102, gn: "二" }], join: [{ gc: 103, gn: "三" }] };
    return gc === "102" ? { ec: 9 } : page(0);
  });
  const task = f.ui.onExportAll();
  await f.tick(500);
  assert.equal(Math.round(f.ui.progress), 67);
  await f.tick(500);
  await task;
  assert.deepEqual(f.calls.map(c => c.gc), [undefined, "101", "102", "103"]);
  assert.equal(f.files.length, 2);
  assert.match(f.ui.status, /成功 2\/3.*失败 1 群.*二.*错误码 9/);
  assert.equal(f.ui.busy, false);
  assert.equal(f.timers.size, 0);
});

test("后发刷新优先；已中止的旧请求不能覆盖新分组", async () => {
  let finish;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  const old = f.ui.onRefresh();
  f.env.fetch = async () => json({ ec: 0, create: [group] });
  await f.ui.onRefresh();
  finish({ ec: 0, join: [group] });
  await old;
  assert.equal(f.ui.groups.create[0], group);
  assert.equal(f.ui.groups.join.length, 0);
  assert.ok(f.calls[0].signal.aborted);
});

test("下载超时、取消及晚到回调只清理一次，且不重复下载", async () => {
  for (const timeout of [true, false]) {
    const f = fixture();
    let late, aborted = 0;
    f.env.GM_download = ({ onload }) => { late = onload; return { abort() { aborted++; } }; };
    const result = assert.rejects(f.main.exportOne(group), timeout ? /超时/ : /已取消/);
    await flush();
    if (timeout) await f.tick(60000);
    else f.main.cancel();
    await result;
    late();
    assert.equal(aborted, 1);
    assert.deepEqual(f.released, ["blob:mock"]);
    assert.equal(f.timers.size, 0);
  }
});

test("无 GM_download 时点击临时链接并延迟释放 URL", async () => {
  const f = fixture();
  delete f.env.GM_download;
  const events = [];
  f.env.document.createElement = () => ({
    style: {}, click() { events.push(this.download); }, remove() { events.push("removed"); },
  });
  f.env.document.body = { appendChild() {} };
  assert.equal(await f.main.exportOne(group), 1);
  assert.deepEqual(events, ["A&B_群_101.csv", "removed"]);
  assert.equal(f.released.length, 0);
  await f.tick(10000);
  assert.deepEqual(f.released, ["blob:mock"]);
});

test("公开批量接口保留回调参数和返回结构，下载被拒后继续", async () => {
  const f = fixture();
  let downloads = 0;
  f.env.GM_download = ({ onload, onerror }) => downloads++ ? onload() : onerror();
  const events = [];
  const task = f.main.exportAll([group, { gc: 102, gn: "群" }], {
    onStart: total => events.push(["start", total]),
    onGroupStart: (g, done, total) => events.push(["group", g.gc, done, total]),
    onGroupDone: (g, n, done, total) => events.push(["ok", g.gc, n, done, total]),
    onGroupFail: (g, message, done, total) => events.push(["fail", g.gc, message, done, total]),
    onFinish: (done, total, failures) => events.push(["finish", done, total, failures.length]),
  });
  await f.tick(500);
  const result = await task;
  const message = "下载失败，请检查下载权限";
  assert.deepEqual(events, [
    ["start", 2], ["group", 101, 0, 2], ["fail", 101, message, 0, 2],
    ["group", 102, 0, 2], ["ok", 102, 1, 1, 2], ["finish", 1, 2, 1],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    done: 1, total: 2, failures: [{ ...group, reason: message }], canceled: false,
  });
  assert.equal(downloads, 2);
  assert.equal(f.released.length, 2);
});

test("桌面版跳转只匹配 mobile 路由，保留路径、查询参数和只读 UA 下的初始化", () => {
  const script = fs.readFileSync(path.join(__dirname, "../src/ua-fix.js"), "utf8");
  for (const navigator of [{ userAgentData: {} }, Object.freeze({})]) {
    const location = { hash: "#/mobile?x=1", replace(hash) { this.hash = hash; } };
    const window = { addEventListener(event, fn) { this[event] = fn; } };
    vm.runInNewContext(script, { window, location, navigator, setTimeout() {} });
    assert.equal(location.hash, "#/member-manage/base-manage?x=1");
    if (navigator.userAgentData) assert.equal(navigator.userAgentData.mobile, false);
    location.hash = "#/mobile/child";
    window.hashchange();
    assert.equal(location.hash, "#/member-manage/base-manage/child");
    location.hash = "#/mobile-other";
    window.hashchange();
    assert.equal(location.hash, "#/mobile-other");
  }
});
