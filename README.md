# CampusPulse AI

高校社团的双语数据工作台。导入报名表或活动照片，核对签到人次，生成带来源的图表和报告，再把需要跟进的事项分配给成员。

[在线体验](https://cam.yuhaocloud.cn) · [使用指南](docs/workspace-guide.md) · [部署说明](docs/deployment.md) · [版本发布](https://github.com/yuhao139088/campuspulse-ai/releases)

![在 AI 分析页选取数据集，提出问题并查看服务端统计](docs/assets/analysis-070.png)

## 用一张表验证一次分析

1. 登录后进入「数据空间」，导入 [社团活动样表](data/demo/club-operations.csv)。这份合成数据包含 8 场活动，记录了 2026 年 5 月至 10 月的报名、签到、预算和满意度。
2. 在「AI 分析」选择刚导入的表，问「10 月签到总数是多少？」。打开来源行，对照下表核算。
3. 继续问「11 月签到为什么下降？」。样表没有 11 月记录，不能据此判断趋势。先向活动负责人补齐记录，再比较两个月的数据。
4. 在图表画布用月份分组，对 `attendance` 求和。将同一分析生成报告，点击来源行复查，再导出 Word 或通过浏览器打印 PDF。

| 10 月活动 | 社团 | 签到人次 |
| --- | --- | ---: |
| 秋日街拍计划 | 摄影社 | 274 |
| 校园无障碍调研 | 志愿服务队 | 131 |
| 新生公开课 | 街舞社 | 216 |
| **合计** | **3 场活动** | **621** |

这里统计的是人次。样表没有参与者标识，同一人参加多场活动会被多次计入。

## 0.7.2 更新

切换浅色主题或英文后，打开其他工作空间页面或刷新时会沿用当前选择。旧版浏览器中已保存的偏好会自动迁移。若希望在其他设备上使用相同设置，请在「系统设置」中保存偏好。

## 管理入口

| 入口 | 适用角色 | 可处理的事项 |
| --- | --- | --- |
| 系统设置 `/settings` | 已登录用户 | 个人偏好、账号安全、双重验证 |
| 管理员空间 `/admin` | 空间所有者、空间管理员、系统管理员 | 当前空间的成员、邀请、数据资产、操作记录和安全策略 |
| 平台管理 `/platform` | 系统管理员 | 全站登录方式、邮件、短信、AI、审核、用户与空间、全站审计 |

桌面端从左侧栏进入「平台管理」，手机端从页头进入。选中分类后可收藏当前地址，例如 `/platform?section=moderation`。页面不显示空间选择器，修改前请确认影响范围。点击「返回管理员空间」回到空间管理。

![平台管理独立页面，展示网站名称、联系邮箱、语言、简介与公告](docs/assets/platform-070.png)

## 数据怎样变成报告

- **资料校对**　CSV 和 Excel 支持导入预览。图片表格按明细行展开，保留原图与识别文本，校对后再统计。误改数据可回查历史版本。
- **计算与检索**　服务端校验空间、数据集和字段。明确的月度合计直接计算，复杂问题由模型规划工具调用。可查看工具结果、引用的知识资料和来源行。异常候选需要人工核实。
- **图表与协作**　画布按数据集隔离。拖动时预览顺序，按 Esc 取消。报告可保存版本、创建限时只读快照或按计划生成。任务记录负责人、截止日期和完成说明。
- **内容复核**　启用审核后，所选内容被标记或服务不可用时，系统暂停操作并给出复核编号。管理员核对待审文本或原图，提交者凭编号查询，通过后重试。

项目使用 Next.js App Router、React、TypeScript、Apache ECharts、NextAuth、Prisma、PostgreSQL 和 S3 兼容存储。模型接口兼容 OpenAI Chat Completions。

## 本地运行

准备 Node.js 22、PostgreSQL 和私有 S3 兼容存储。以下命令从项目根目录执行。

```sh
npm ci
cp .env.example .env
```

Windows PowerShell 可用 `Copy-Item .env.example .env`。在 `.env` 中设置 `DATABASE_URL`、`NEXTAUTH_URL`、`NEXTAUTH_SECRET`、`NEXT_PUBLIC_APP_URL` 与 `S3_*`。模型、邮件和短信按需配置。请使用独立测试资源，勿提交实际密钥。

```sh
npm run db:generate
npx prisma migrate deploy
npm run dev
```

访问 [本地工作台](http://localhost:3000)。生产环境请先阅读[部署说明](docs/deployment.md)，并核对数据库迁移、对象存储和定时任务。

## 如何验证

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

浏览器测试需安装 Chromium，或将 `PLAYWRIGHT_BROWSER_CHANNEL` 设为 `chrome` 使用已安装的 Chrome。隔离联调还会检查权限、OCR、内容审核、画布、报告和任务，步骤见[测试指南](docs/testing-guide.md)。示例均使用合成资料，请勿向演示站上传真实学生信息。

## 文档

| 读者 | 参考资料 |
| --- | --- |
| 使用者 | [操作指南](docs/workspace-guide.md) · [作品介绍](docs/作品介绍.md) · [演示脚本](docs/demo-script.md) |
| 管理员 | [登录与认证](docs/authentication.md) · [内容审核](docs/content-moderation.md) · [安全说明](docs/security.md) |
| 开发者 | [系统架构](docs/architecture.md) · [技术说明](docs/competition-technical-document.md) · [测试指南](docs/testing-guide.md) |
| 评审 | [项目说明](docs/competition.md) · [材料核对](docs/competition-checklist.md) |

## 团队

**SWSH** · 黑龙江职业学院第二校区

开发成员为郑宇豪、尤一龙、关博然。指导教师为冯玉雷、张兴华。
