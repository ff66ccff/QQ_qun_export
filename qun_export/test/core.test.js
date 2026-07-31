/* tests for src/core.js — run: node --test test/ */
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/core.js");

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
  assert.equal(core.formatDate(1727764101), "2024-10-01");
  assert.equal(core.formatDate(0), "");
  assert.equal(core.formatDate(null), "");
  assert.equal(core.formatDate("not-a-number"), "");
});

test("buildCsv 产出 BOM + 表头 + 数据行", () => {
  const members = [
    { uin: 296120803, nick: "Electron", card: "", role: 0, g: 0, qage: 17,
      join_time: 1727764101, last_speak_time: 1727768823, lv: { point: 0, level: 1 } },
    { uin: 2443637664, nick: "𓉈", card: "卡,片", role: 2, g: 1, qage: 9,
      join_time: 1727764113, last_speak_time: 1727768772, lv: { point: 5, level: 2 } },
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
  } finally {
    delete global.fetch;
  }
});

test("getMembers 携带分页参数", async () => {
  const calls = [];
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
    delete global.fetch;
  }
});
