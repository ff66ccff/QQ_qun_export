# 群成员导出助手 · QQ群管理

一个 Tampermonkey（油猴）用户脚本，为 [QQ群官网 - 成员管理页](https://qun.qq.com/#/member-manage/base-manage) 提供可视化导出面板：列出你的全部 QQ 群，支持搜索，一键导出任意群的全部成员列表为 CSV（Excel 可直接打开）。

## ✨ 功能特性

- **可视化面板**：页面右下角悬浮按钮，点击展开面板，无需手动翻页抓取
- **全群三分类**：我创建的 / 我管理的 / 我加入的，分类折叠展示，含群数与成员数
- **搜索过滤**：按群名或群号即时过滤
- **单群导出**：选中任意群，导出该群全部成员为 CSV
- **一键全导出**：遍历所有群，每个群生成一个独立 CSV 文件，带实时进度条，可中途取消
- **字段完整**：导出 13 个字段，覆盖页面能获取到的所有成员信息
- **Excel 友好**：UTF-8 BOM 编码，中文无乱码；自动转义特殊字符，防止 CSV 公式注入
- **自动适配**：强制桌面版页面，自动拦截 `#/mobile` 移动端重定向

## 📦 安装

1. 安装浏览器扩展 [Tampermonkey](https://www.tampermonkey.net/)（Chrome / Edge / Firefox 均支持）
2. 打开 [qun_export.user.js](qun_export.user.js) 原始文件页面，Tampermonkey 会自动弹出安装确认
   - 或者：Tampermonkey 管理面板 → **实用工具** → **导入** → 选择本仓库的 `qun_export.user.js`
3. 打开 [QQ群管理 - 成员管理](https://qun.qq.com/#/member-manage/base-manage)，页面右下角出现 ⚙ 按钮即安装成功

## 🚀 使用

1. 登录 [QQ群官网](https://qun.qq.com/)，进入「成员管理 → 基础管理」页面
2. 点击右下角 **⚙** 打开面板，自动加载你的全部群
3. **导出单个群**：在群列表点击目标群右侧的「导出」按钮
4. **一键导出全部群**：点击面板底部的「一键导出全部群」，进度条实时显示，可随时点「取消」停止（已下载文件保留）

导出的 CSV 每个文件对应一个群，文件名格式：`{群名}_{群号}.csv`。

## 📄 CSV 字段

| 列名 | 说明 |
|---|---|
| QQ号 | 成员 QQ 号 |
| 昵称 | QQ 昵称 |
| 群名片 | 群内备注名（可为空） |
| 群角色 | 群主 / 管理员 / 成员 |
| 性别 | 男 / 女 / 未知 |
| Q龄 | 注册时长（年） |
| 入群时间 | 加入该群的日期 |
| 最后发言时间 | 最近一次发言日期 |
| 等级 | 群等级数字 |
| 积分 | 群活跃积分 |
| 等级名 | 等级名称（潜水 / 冒泡 / 活跃…） |
| 群号 | 所属群的群号 |
| 群名 | 所属群的群名 |

## 🔧 原理简述

脚本直接调用 QQ 官方接口（`cgi-bin/qun_mgr/get_group_list` 与 `cgi-bin/qun_mgr/search_group_members`），通过 Cookie 中的 `skey` 本地计算 `bkn` 鉴权参数，按 `st`/`end` 游标分页拉取（每页 200 条），不依赖页面 DOM 渲染，速度快且字段全。

## 🛠 开发者

### 目录结构

```
qun_export.user.js      # 最终交付的油猴脚本（可直接安装）
qun_export/             # 源码工程
├── header.txt          # 油猴元数据（构建时拼接到文件头）
├── build.js            # 构建脚本：拼接各模块 → dist/qun_export.user.js
├── package.json
├── src/
│   ├── ua-fix.js       # 桌面版强制（UA 覆盖 + 拦截 #/mobile）
│   ├── core.js         # 纯逻辑：bkn 计算、CSV 生成、接口封装（可单测）
│   ├── ui.js           # 浮动面板 UI
│   └── main.js         # 导出编排 + 模块接线
└── test/
    └── core.test.js    # 单元测试（Node 内置 test runner）
```

### 构建与测试

```bash
# 需要 Node.js ≥ 18
cd qun_export

# 构建（生成 dist/qun_export.user.js）
npm run build

# 运行单元测试
npm test
```

## ⚠️ 免责声明

- 本脚本仅用于个人合法用途，请遵守 QQ 平台的使用规范与当地法律法规
- 脚本通过正常浏览器接口获取公开的群成员信息，不涉及任何破解或侵入行为
- 请勿将导出的成员数据用于骚扰、营销轰炸、倒卖隐私等非法用途，由此产生的后果与作者无关
- 接口可能随 QQ 平台更新而变化，如遇失效请提 [Issue](https://github.com/ff66ccff/qun-member-export/issues)

## 📄 License

[MIT](LICENSE) © 2026 [ff66ccff](https://github.com/ff66ccff)

> 本项目由 ff66ccff 开发，使用 **DeepSeek V4 Flash** 辅助编码与测试。
