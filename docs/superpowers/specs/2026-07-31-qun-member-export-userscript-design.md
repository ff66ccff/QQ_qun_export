# QQ群管理 成员导出油猴脚本 — 设计文档

> 这是原始设计快照。后续实测将分页窗口调整为 40 条。当前实现、导出约定和错误处理见 [README](../../../README.md) 与[审查记录](../../export-review.md)。

- 日期：2026-07-31
- 项目：qun-member-export-userscript
- 状态：已获用户批准

## 1. 目标

为 https://qun.qq.com/#/member-manage/base-manage 编写一个 Tampermonkey 油猴脚本，提供一个浮动面板：
- 列出登录账号的**全部群**，分三分类展示（我创建的 / 我管理的 / 我加入的）
- 提供**搜索框**按群名过滤
- 支持**选中单个群导出**其全部成员为 CSV
- 支持**一键导出全部群**，每个群生成一个独立 CSV 文件
- CSV 使用 UTF-8 BOM，包含该页面能获取到的所有成员字段

## 2. 已探明的后端接口

### 2.1 群列表

```
POST //qun.qq.com/cgi-bin/qun_mgr/get_group_list?bkn=<token>&ts=<ms>
Content-Type: application/x-www-form-urlencoded
Body: bkn=<token>
```

响应：
```json
{
  "ec": 0, "errcode": 0, "em": "",
  "create": [{ "gc": 663117283, "gn": "...", "owner": 296120803 }, ...],
  "manage": [{ "gc": 756900261, "gn": "...", "owner": ... }, ...],
  "join":   [{ "gc": 817041, "gn": "...", "owner": ... }, ...]
}
```

- 三个分类互不重叠（实测交集为 0）
- `gn`（群名）含 HTML 实体，需解码（如 `&nbsp;`、`&amp;`、`&quot;`）
- 用户实测：create=4, manage=9, join=213

### 2.2 成员列表

```
POST //qun.qq.com/cgi-bin/qun_mgr/search_group_members?bkn=<token>&ts=<ms>
Content-Type: application/x-www-form-urlencoded
Body: st=<start>&end=<end>&sort=1&gc=<群号>&group_id=<群号>&bkn=<token>
```

- `st`/`end` 为含端点的游标（`st=0&end=9` 返回 10 条）
- 单次上限 `max_count: 200`，脚本使用 `st=i&end=i+199` 每请求 200 条
- 终止条件：`st >= count`（count 为群总人数）

响应：
```json
{
  "ec": 0, "errcode": 0, "em": "", "cache": 0,
  "adm_num": 3,
  "levelname": { "1": "潜水", "2": "冒泡", ... },
  "mems": [ { "uin": 820788685, "role": 0, "g": 0, "join_time": 1753593627,
               "last_speak_time": 1785507213, "lv": {"point":0,"level":1},
               "card": "...", "tags": "-1", "flag": 0, "nick": "...",
               "qage": 7, "rm": 1 } ],
  "count": 111, "svr_time": ..., "max_count": 200, "search_count": 111, "extmode": 0
}
```

### 2.3 鉴权：bkn 计算

- `bkn` 由 Cookie 中 `skey`（若登录 p.qq.com 域则为 `p_skey`，取 `skey` 优先）计算
- 标准 QQ 算法：
  ```js
  const hash = 5381;
  for (const c of skey) hash += (hash << 5) + c.charCodeAt(0);
  return (hash & 2147483647).toString();
  ```
- 请求同源，浏览器自动携带 Cookie，无需手动处理

## 3. 脚本架构

单文件 `qun_export.user.js`，模块化分节：

```
头部元数据 (@match https://qun.qq.com/*, @run-at document-start,
           @grant GM_download)
├─ 桌面版强制（UA 覆盖 + #/mobile 拦截）— 复用探针已验证代码
├─ bkn 模块：从 Cookie 计算 bkn，含缓存与失败检测
├─ API 客户端：getGroupList() / getMembers(gc, st, end)
├─ CSV 生成：字段映射 + 转义 + UTF-8 BOM
├─ 浮动面板 UI：注入 DOM，最小样式
└─ 导出编排：导出单群 / 导出全部群（进度 + 可取消）
```

模块边界：
- bkn 模块唯一依赖：`document.cookie`
- API 客户端唯一依赖：`bkn`、`fetch`
- CSV 生成：纯函数，无 DOM 依赖（可独立测试）
- UI 层：唯一操作 DOM 的地方

## 4. 面板 UI（最小实现）

- 右下角悬浮按钮（⚙ 或下载图标），点击开合面板
- 面板结构：
  - 顶部：搜索框（按群名过滤）+ 刷新按钮
  - 三分类分区，可折叠；每区显示群数与成员数
  - 每个群一行：`[群名] [群号] [人数] [导出]`
  - 底部：`[一键导出全部群]` + 进度条 + 取消按钮
- 样式：固定定位、浅色背景、圆角，保持工整即可，不追求视觉精美
- 群成员数：可在选中/展示时按需拉取第一页获取 `count`（避免 213 群全部预加载造成 200+ 请求）

## 5. CSV 字段映射

| CSV 列 | 来源 | 说明 |
|---|---|---|
| QQ号 | `uin` | |
| 昵称 | `nick` | |
| 群名片 | `card` | 空则留白 |
| 群角色 | `role` | 0→群主, 1→管理员, 2→成员 |
| 性别 | `g` | 0→男, 1→女, -1→未知 |
| Q龄 | `qage` | 年 |
| 入群时间 | `join_time` | Unix秒 → `YYYY-MM-DD` |
| 最后发言时间 | `last_speak_time` | Unix秒 → `YYYY-MM-DD` |
| 等级 | `lv.level` | 数字 |
| 积分 | `lv.point` | 数字 |
| 等级名 | `levelname[level]` | 如"潜水 / 活跃" |
| 群号 | gc | 全导出时区分来源 |
| 群名 | gn | 全导出时区分来源 |

- CSV 规则：首列含 UTF-8 BOM（`\uFEFF`）；字段含逗号/引号/换行时用 `"` 包裹并转义内部 `"` 为 `""`
- 文件名：`{群名}_{群号}.csv`，清洗 `\/:*?"<>|` 与首尾空格

## 6. 导出流程

### 6.1 导出单群
1. 面板点击某群"导出"
2. `getMembers(gc, 0, 199)` → 得 `count`
3. 循环 `st = 0, 200, 400...` 直至 `st >= count`，每请求间隔 400ms
4. 聚合 `mems` → 生成 CSV → `GM_download` 触发下载

### 6.2 一键导出全部群
1. 顺序：我创建的 → 我管理的 → 我加入的
2. 对每个群执行"导出单群"逻辑，逐群下载 CSV
3. 每群请求间隔 500ms，群间额外 800ms 间隔
4. 进度条：`已完成群数 / 总群数`
5. 中途可取消；已下载文件保留；单群失败则跳过并记录原因，继续下一个

## 7. 错误处理与边界

| 场景 | 处理 |
|---|---|
| bkn 计算失败 / Cookie 缺失 | 面板提示"未登录或登录已过期，请刷新页面重登" |
| 接口返回 `ec != 0` | 面板红字显示 `em` 错误；单群导出中断，全导出跳过该群 |
| 群过多 / 触发风控 | 请求间隔 + 失败退避（指数退避，最多 3 次重试） |
| 普通成员群（无管理权限，接口拒绝） | 全导出时跳过并在结果日志中记录 |
| 群成员为 0 | 直接生成空表头 CSV（或不生成，记录 0 人） |
| 213 群全导耗时 | 约 2~4 分钟，进度条实时显示，可取消 |

## 8. 非目标（YAGNI）

- 不合并 CSV、不打 zip（用户明确：每个群一个 CSV）
- 不做 Excel xlsx（用户明确：CSV）
- 不做群内搜索、筛选、排序（页面自带，不重复实现）
- 不做批量导入、加好友等衍生功能
- 不追求 UI 视觉美化（用户明确：工整即可）

## 9. 参考文件

- `D:\QQ群管理\参考\browser_export.js` — 旧 DOM 抓取方案（不使用，仅参考字段语义）
- `D:\QQ群管理\参考\qun_probe.user.js` — 探针脚本（UA 强制 + 抓包逻辑可复用）
- `D:\QQ群管理\qun_probe_*.json` — 抓包数据（接口结构依据）
