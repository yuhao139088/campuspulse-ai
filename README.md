# CampusPulse AI

CampusPulse AI 是面向高校社团与校园组织的双语运营数据工作台。它把分散在表格、活动图片和团队协作中的信息，整理为可核对的数据记录，并辅助完成分析、图表、报告与后续任务。

在线演示：[cam.yuhaocloud.cn](https://cam.yuhaocloud.cn)
项目仓库：[yuhao139088/campuspulse-ai](https://github.com/yuhao139088/campuspulse-ai)

评审账号：judge@campuspulse.ai（系统管理员）。该账号具有全站管理权限；登录凭据通过评审专属受控渠道提供，不在公开仓库、视频或公开文档中发布。

## 项目场景

社团活动的报名、签到、预算、问卷和图片记录经常分散在不同文件中。人工汇总需要重复整理，分析结论也不容易追溯到原始记录。CampusPulse AI 提供从资料导入到复盘协作的一体化流程，让团队可以在同一空间内检查数据、追问指标依据、生成图表和报告，并把建议转为可跟进的任务。

## 功能概览

| 模块 | 主要能力 |
| --- | --- |
| 工作空间 | 个人与社团空间、成员邀请、角色权限、操作审计 |
| 数据管理 | 导入 CSV、Excel 和图片；查看字段、预览、质量提示与来源证据 |
| AI 分析 | 用自然语言提问；按权限限定数据集；查看工具轨迹、计算结果和引用 |
| 可视化 | 将建议图表加入画布；图表按数据集隔离；支持编辑、保存与 PNG 导出 |
| 报告与任务 | 生成中英文报告、修订及查看版本；为行动任务指定负责人和截止日期，记录完成说明 |
| 账号安全 | 邮箱及已配置的手机号登录、TOTP 双重验证、恢复码和敏感操作验证 |
| 平台管理 | 配置登录、邮件、短信、人机验证、AI 服务、内容审核、导入规则及 GitHub OAuth |

## 设计原则与 AI 边界

- 模型通过 OpenAI-compatible Chat Completions 接口接入；服务端将当前账号有权访问的数据集和允许使用的工具限定在本次分析范围内。
- 求和、计数、平均、比率等数值由服务端代码根据当前数据计算。模型负责理解问题、选择工具并组织解释，不负责凭空产生统计值。
- AI 分析显示实际执行阶段、工具结果和数据来源。明确的月度签到合计由服务端直接计算，缺少指定月份时提示数据边界和补录任务。报告中心直接生成和复用已保存分析均使用工具结果，并链接到参与计算的数据行。
- 关键数值以服务端统计卡片和原始行呈现；模型说明使用定性文字。分析、报告和月度图表可使用同一计算口径。画布由服务端汇总数据，浏览器接收聚合结果。
- 导入多页 Excel 时可选择工作表。导入图片后可对照原图与 OCR 文本修正单元格，确认后再用于分析。只有识别文本时，系统保留逐行文本，便于人工整理。
- 空间知识库支持团队维护统计口径和操作规范。分析结合已授权空间资料与内置运营知识卡，展示工具实际返回的资料及版本。资料检索采用中英文词项排序。
- 已启用的审核服务标记内容或不可用时，系统生成复核编号并暂停原操作。管理员可在复核详情中预览图片、下载原图或待审文本，发起人按编号查询裁决结果。
- 数据集、图表、报告与资料删除，以及成员权限撤销等操作，使用统一的确认窗口。
- 模型自评置信度未经统计校准；异常检测只给出待复核候选，不证明成因或因果关系。
- 示例空间中的数据是原创合成数据；当前材料不宣称已完成真实校园试点、商业化验证或独立模型基准测试。

## 技术栈

Next.js App Router、React、TypeScript、Tailwind CSS、Apache ECharts、PostgreSQL、Prisma、NextAuth、S3 兼容私有对象存储、Vitest 与 Playwright。

## 本地运行

### 环境要求

- Node.js 22 或更高版本
- PostgreSQL
- S3 兼容对象存储
- 可选：视觉模型/OCR 服务、SMTP、短信认证及腾讯云验证码配置

### 安装

    npm ci
    cp .env.example .env

填写本地数据库与会话配置。外部服务凭据按需填写；不要把真实密钥、个人数据或生产环境配置提交到 Git。

    npm run db:generate
    npx prisma migrate deploy
    npm run dev

默认地址为 http://localhost:3000。环境变量名称与用途以 .env.example 为准。

## 质量检查

    npm run typecheck
    npm run lint
    npm test
    npm run build
    npm run test:e2e

测试素材和手动验收步骤见 [测试指南](docs/testing-guide.md)。浏览器测试需要 Chromium；端到端业务测试还需按指南配置隔离的测试服务。测试通过不等于真实用户研究或模型效果认证。

## 文档

- [作品介绍](docs/作品介绍.md)
- [系统架构](docs/architecture.md)
- [认证与系统配置](docs/authentication.md)
- [AI 内容审核与人工复核](docs/content-moderation.md)
- [生产部署](docs/deployment.md)
- [竞赛技术说明](docs/competition-technical-document.md)
- [测试指南](docs/testing-guide.md)
- [演示脚本](docs/demo-script.md)
- [安全说明](docs/security.md)
- [竞赛核对清单](docs/competition-checklist.md)

国赛评审 PDF 通过参赛渠道单独提供，原创测试素材位于 `data/test-materials/`。

## 团队

开发成员：郑宇豪、尤一龙、关博然。指导教师：冯玉雷、张兴华。

---

CampusPulse AI · 2026
