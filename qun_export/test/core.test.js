/* tests for src/core.js — run: npm test */
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/core.js");

// 日期按浏览器本地时区导出，构造同一日历日以避免 UTC 跨日。
const localTime = new Date(2024, 9, 1, 0, 5).getTime() / 1000;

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
  assert.equal(core.csvEscape("=SUM(A1)"), '"=SUM(A1)"');
  assert.equal(core.csvEscape("+123"), '"+123"');
  assert.equal(core.csvEscape("-text"), '"-text"');
  assert.equal(core.csvEscape("@mention"), '"@mention"');
});

test("formatDate Unix 秒 → YYYY-MM-DD", () => {
  assert.equal(core.formatDate(localTime), "2024-10-01");
  assert.equal(core.formatDate(localTime - 600), "2024-09-30");
  assert.equal(core.formatDate(0), "");
  assert.equal(core.formatDate(null), "");
  assert.equal(core.formatDate("not-a-number"), "");
});

test("buildCsv 产出 BOM + 表头 + 数据行", () => {
  const members = [
    { uin: 296120803, nick: "Electron", card: "", role: 0, g: 0, qage: 17,
      join_time: localTime, last_speak_time: localTime + 3600, lv: { point: 0, level: 1 } },
    { uin: 2443637664, nick: "𓉈", card: "卡,片", role: 2, g: 1, qage: 9,
      join_time: localTime + 12, last_speak_time: localTime + 7200, lv: { point: 5, level: 2 } },
  ];
  const csv = core.buildCsv(members, { 1: "潜水", 2: "冒泡" }, 663117283, "测试群");
  assert.ok(csv.startsWith("﻿"));
  const lines = csv.replace("﻿", "").split("\r\n");
  assert.equal(lines[0], "QQ号,昵称,群名片,群角色,性别,Q龄,入群时间,最后发言时间,等级,积分,等级名,群号,群名");
  assert.equal(lines[1], "296120803,Electron,,群主,男,17,2024-10-01,2024-10-01,1,0,潜水,663117283,测试群");
  assert.equal(lines[2], '2443637664,"𓉈","卡,片",成员,女,9,2024-10-01,2024-10-01,2,5,冒泡,663117283,测试群');
});

test("getGroupList POST URL 与方法体", async () => {
  const calls = [];
  const originalFetch = global.fetch;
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
    assert.equal(calls[0].opts.redirect, "error");
  } finally {
    global.fetch = originalFetch;
  }
});

test("getMembers 携带分页参数", async () => {
  const calls = [];
  const originalFetch = global.fetch;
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
    global.fetch = originalFetch;
  }
});

test("实体只解码一次，保留文字，文件名不截断代理对", () => {
  assert.equal(core.decodeHtml("<群>&amp;lt;&#x1F600;&#39;&#65;"), "<群>&lt;😀'A");
  assert.equal(core.decodeHtml("&#x110000;&#xD800;"), "��");
  assert.equal(core.cleanFileName("群".repeat(59) + "😀"), "群".repeat(59));
  assert.equal(core.cleanFileName("a\0b&#47;c"), "a_b_c");
});

test("实际 CSV 为公式形文本添加单引号，保留字段转义和数字", () => {
  for (const value of ["=1+1", "+2", "-3", "@name", "  =1", "\t1", "\r2", "\n3", "＝4"]) {
    const csv = core.buildCsv([{ uin: 1, nick: value }], {}, 2, "群");
    assert.ok(csv.endsWith("1," + core.csvEscape("'" + value) + ",,,未知,,,,,,,2,群"));
  }
  const csv = core.buildCsv([{ uin: 1, nick: "a-b", card: '=a,"b"', lv: { level: 1, point: -2 } }],
    { 1: "@等级" }, 2, "=群");
  assert.ok(csv.endsWith('1,a-b,"\'=a,""b""",,未知,,,,1,"-2",\'@等级,2,\'=群'));
});

test("缺少可选字段和异常映射键时不导出原型属性", () => {
  const csv = core.buildCsv([{ uin: 7, role: "constructor", g: "toString", lv: { level: "__proto__" } }], {}, 2, "群");
  assert.ok(csv.endsWith("7,,,constructor,toString,,,,__proto__,,,2,群"));
});
