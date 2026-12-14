# 生产部署与维护

升级前备份业务数据库与当前运行目录。通过 Prisma 部署待执行的迁移，然后检查健康接口、登录和管理员复核详情。审核材料预览和下载可先用合成样例核验。内容审核默认关闭，配置入口见[内容审核](content-moderation.md)。

任务分派版本新增可空字段和索引。迁移完成后，核对旧任务能够读取、新任务能设置负责人及日期，并检查画布聚合接口和数据源权限。

生产部署使用独立应用服务、PostgreSQL、私有对象存储和 HTTPS 反向代理。域名、端口、账号凭据及证书私钥由运营者在服务器侧维护，不写入项目仓库。

## 从 0.6.6 升级到 0.7.0

本次拆分管理入口，数据库结构和依赖清单中的依赖版本未变。备份当前运行目录、数据库和私有配置，再构建新版本。确认反向代理将 `/platform` 及带查询参数的请求转给应用，保留 `/admin`。

切换后检查健康接口和静态资源。未登录访问平台页应进入登录流程，空间管理员不能读取全站配置。系统管理员应能直接打开 `/platform?section=audit` 并返回管理员空间。若任一权限检查失败，恢复旧运行目录并复核。

## 部署前

1. 准备受支持的 Node.js 运行环境、PostgreSQL 和持久化 S3 兼容存储。
2. 准备环境变量；至少包括数据库连接、会话密钥和对象存储访问参数。
3. 按需要配置 AI、OCR、SMTP、短信、OAuth 和人机验证服务。
4. 为数据库和对象文件建立可恢复备份，确认保留周期及权限。
5. 检查依赖、Git 状态、迁移兼容性和公开材料，确保没有真实凭据。

## 本地部署步骤

    npm ci
    npm run db:generate
    npm run db:validate
    npx prisma migrate deploy
    npm run typecheck
    npm run lint
    npm test
    npm run build

启动前配置生产环境变量，并按平台说明部署 Next.js standalone 产物或受支持的 Node.js 服务。不要将 .env、证书私钥、数据库 dump 或对象存储密钥复制到公开构建产物。

## 版本发布

部署前先同步源码，再在隔离的 release 目录安装锁定依赖、生成 Prisma Client、执行数据库迁移并构建。只有构建与健康检查成功后才切换运行版本。失败时回退应用版本；已提交的数据库迁移不会因代码回退自动撤销，因此迁移应保持兼容。

本项目服务器维护脚本位于 tools/server-release.sh。该脚本依赖目标服务器的目录、权限、环境变量和服务配置，只能在确认目标主机与备份状态后执行。

## 配置与安全

SMTP、短信、AI、OAuth 与人机验证凭据只由服务器环境或加密的平台配置提供。管理页面可以保存服务配置，但不应回显密钥。

生产环境必须设置 `DEMO_AUTH_ENABLED=false`。Demo 登录只允许用于隔离的本地测试环境，且必须显式提供 `DEMO_EMAIL` 与 `DEMO_PASSWORD`；源码不包含默认 demo 凭据。

由会话密钥派生的配置加密密钥需要安全备份。密钥轮换前确认现存加密数据和 TOTP 密钥能够迁移，避免服务启动后无法解密旧值。

反向代理使用 HTTPS，禁用对认证和用户私有 API 的缓存，仅把请求转发到受限的应用监听地址。数据库和对象存储管理接口应限制在可信网络范围内。

## 健康检查与日志

部署后检查应用服务状态、数据库连接、对象存储、登录页和 /api/health。检查日志时不得复制密码、验证码、授权头、会话 Cookie 或供应商密钥到工单或公开报告中。

## 备份恢复

数据库和对象文件必须一致备份；环境密钥按独立权限策略保存。恢复前先在隔离环境检查备份，并在维护窗口执行。验证数据库、文件对象、会话密钥及应用版本相互兼容后再恢复服务。

更多配置见认证说明、安全说明与 Nginx 配置示例。

## 0.6.0 升级与定时服务

先备份应用目录、数据库、配置与对象存储。按顺序执行 Prisma 迁移，确认 DatasetRevision、DatasetTrash、ReportSchedule、ReportShare、AiMeter 和审核备注字段存在。部分表由 SQL 迁移管理，勿用 db push 替代。旧运行版本回滚时保留新增表。

使用仓库中 Linux 脚本前，核对安装路径、服务账号、数据库名、存储和 3100 端口与本机一致。以下命令假定在项目目录执行，并使用具备管理权限的账号。

```sh
install -m 700 tools/campuspulse-objects.cjs /usr/local/sbin/campuspulse-objects.cjs
install -m 700 tools/campuspulse-backup.sh /usr/local/sbin/campuspulse-backup
install -m 700 tools/campuspulse-monitor.sh /usr/local/sbin/campuspulse-monitor
install -m 700 tools/campuspulse-reports.sh /usr/local/sbin/campuspulse-reports
```

- 备份读取当前版本的 Node 依赖与受保护配置，导出 PostgreSQL 和对象桶。核对对象大小、校验值、活跃数据及回收站引用。仅完整成功的快照含 VERIFIED 标记，自动轮换只针对已验证且超过保留期的时间目录。定期另存异地副本并试恢复。
- 每五分钟运行监控脚本，检查站点和最近 26 小时备份。告警写入系统日志，可用 `journalctl -t campuspulse` 查看。
- 调度需在受保护的应用环境文件中配置独立随机 REPORT_CRON_SECRET，至少 32 字符。重启后每五分钟由系统计划任务执行 campuspulse-reports。脚本只访问本机服务，禁止把密钥放入命令参数、前端或版本库。每批最多处理十个计划。
