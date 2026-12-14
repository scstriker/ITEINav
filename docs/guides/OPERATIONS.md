# 团队版部署与恢复

## 执行边界

本文供部署维护者使用。执行状态见 [BACKLOG.md](../BACKLOG.md)，运行证据见 [验证记录](../verification/BOOTSTRAP.md)。按 [ADR-005](../decisions/ADR-005.md)，当前先部署自身会话认证的私有导航；Access、跨应用 SSO、Tunnel 和运营商验收另行恢复。

## 自身会话部署

复制下节所列两份模板后，设置以下差异。此模式仅需 Workers、两个 D1 和现有 Cloudflare 域名，无需激活 Access 或 R2。

| 配置 | 值 |
|---|---|
| 两个 Worker 的 `AUTH_MODE` | `session` |
| 导航 `PUBLIC_ORIGIN`、`AUTH_URL` 和身份 `AUTH_URL`、`NAV_URL` | 同一个正式 HTTPS origin，例如 `https://nav.example.com`；实际地址仅写入忽略的本地配置 |
| 导航 `routes` | 一个与 origin 匹配的自定义域名 |
| 身份 `routes` | 空数组；只能通过内部 service binding 到达 |
| 导航 `services` | 保留 `IDENTITY` 的 `IdentityDirectory` 命名入口，新增 `AUTH_SERVICE` 指向同一身份 Worker，后者不设 `entrypoint` |
| 导航 `ICON_STORAGE`、`r2_buckets` | `d1`、空数组；应用导航迁移 `0002_team_icons.sql` |

保留关闭默认域、预览域和静态资源先经 Worker 的设置。此模式不配置 Access AUD；删除模板中的 Access 占位变量。

首次初始化输入 `identity/bootstrap-input.local.json` 使用 `authMode: "session"`，填写上述 `authURL`、管理员用户名和邮箱，不需要 `teamDomain`。在身份目录运行 `npm run bootstrap -- bootstrap-input.local.json`，生成随机管理员密码与独立 secret，不生成 OIDC 客户端。输出已存在时脚本拒绝覆盖。

空库依次应用导航 `schema.sql`、导航迁移、身份迁移和 `identity/bootstrap.local.sql`。先部署没有公开路由的身份 Worker，通过 Wrangler secret 设置 `BETTER_AUTH_SECRET`，再部署导航。secret 从本地凭据读取，经标准输入传给 Wrangler，不写入命令参数或日志。初始化 SQL 仅执行一次。

上线前运行 `npm run smoke:team:session`，其真实本地 Workers/D1 用例覆盖登录、权限、D1 图标、密码重置、停用与退出。上线后核对 AC-018：匿名首页跳转登录、匿名 API 拒绝、管理员登录和目录操作、默认域关闭。用户首次登录信息只交付到本地忽略文件。

本模式完整导航 D1 SQL 已包含图标，不需要 R2 对象备份。首次上线留存两库 SQL、校验和与部署版本；新增内容后和每次升级前再备份。持续备份频率、异地副本及保留周期作为后续运维项，不把一次导出记为自动备份。更改 `ICON_STORAGE` 前需迁移已有对象。

## 批量成员上线

1. 用有效的 `CLOUDFLARE_API_TOKEN` 运行 `wrangler whoami`。令牌需授权目标账号的身份 Worker 和身份 D1。通过 CLI 管理发信 DNS 时，还需要发信域所在 DNS 区域的相应权限。
2. 通过 Resend 已有管理密钥列出或添加发信子域，按 Resend 返回的记录配置和验证 DNS。使用该子域专用的发信密钥，向两种收件域各做一次受控投递验证。将发信地址写入身份 Worker 忽略的 `wrangler.local.jsonc` 的 `vars.RESEND_FROM`，通过 Wrangler secret 写入 `RESEND_API_KEY` 和 `MEMBER_INITIAL_PASSWORD`。
3. 备份身份 D1 后，用 `npx wrangler d1 migrations apply AUTH_DB --remote --config identity/wrangler.local.jsonc` 执行增量迁移，再用 `npm run deploy -- --identity` 发布。通过正式入口验证管理员可登录、试验成员能激活和找回，且改密会撤销旧会话。
4. 按[身份服务说明](../../identity/README.md#批量开户与邮箱找回)预检名单，确认没有冲突后使用 `--apply`。汇总实际新建和已存在的账号数。

## 通用配置与 Access 模式

根目录 `npm run deploy` 只部署团队导航。身份部署使用 `npm run deploy -- --identity`。两者均先检查配置和构建，迁移不会随代码发布自动执行。上游 `wrangler.toml`、安装器、KV 和 `db:init:remote` 不用于团队版。

复制 `wrangler.team.jsonc` 为 `wrangler.team.local.jsonc`，复制 `identity/wrangler.jsonc` 为 `identity/wrangler.local.jsonc`。两份本地文件均已被 Git 忽略，保持标准 JSON 格式。

| 配置项 | 填写要求 |
|---|---|
| `account_id`、`name` | 目标账号和独立 Worker 名称 |
| `d1_databases` | 导航绑定 `DB`，身份绑定 `AUTH_DB`；使用两个独立的真实数据库 ID |
| `routes` | 每份配置只设一个 `{ "pattern": "实际主机名", "custom_domain": true }` |
| 导航 `vars` | HTTPS `PUBLIC_ORIGIN`、`AUTH_URL`；真实 `ACCESS_TEAM_DOMAIN` 和导航应用专属 `ACCESS_AUD` |
| 身份 `vars` | HTTPS `AUTH_URL`、导航的 `NAV_URL`；地址不带路径或尾斜杠 |
| 导航 `services`、`r2_buckets` | `IDENTITY` 指向身份 Worker 的 `IdentityDirectory`；`ICONS` 指向私有 R2 桶 |
| `ICON_FETCH_HOSTS` | 默认空；仅添加维护者信任的公网图标域名，以逗号分隔 |

保留两份配置的 `workers_dev: false`、`preview_urls: false`、`assets.run_worker_first: true`。R2 不启用公共域或 `r2.dev`；只由受鉴权的导航 API 读取。身份域和导航域必须不同，身份域不能依赖自身的 Access 登录。

只检查和打包，不发布：

```powershell
npm run check:team-deploy
npm run check:team-deploy -- --identity
npm run deploy:team:dry-run
npm run deploy:team:dry-run -- --identity
```

上表的两个独立域名、Access AUD 和 R2 要求仅适用于 `access` 模式；`session` 按上一节覆盖。检查器按选定模式验证配置结构、入口、资源绑定和域名形状，不证明账号、AUD、策略或云端资源存在。生产验证仍需真实请求。

## Access 模式首次部署和通用升级

1. 按 [Cloudflare 接入](../../integration/README.md) 恢复预检、身份初始化及 OIDC 配置。确认 Token 有效；不把身份 secret 或客户端密钥写入 `vars`。
2. 创建两个 D1 和私有 R2 桶，填写本地配置。空导航库先执行 `schema.sql`，再执行团队迁移；已有 CF-Navs 库先备份，仅执行增量迁移。身份库按自身迁移和 bootstrap 初始化。
3. 通过本地检查、smoke 和恢复演练。先部署身份，再配置导航的 Access 应用、允许成员和专属 AUD，然后部署导航及两个样例。每个应用各用自己的 AUD。
4. 留存代码提交、两个 Worker Version ID、迁移列表和备份编号。通过下面的真实验收后，才记录上线完成。

空导航库初始化和增量迁移是两个独立操作：

```powershell
npx wrangler d1 execute DB --remote --config wrangler.team.local.jsonc --file schema.sql
npx wrangler d1 migrations apply DB --remote --config wrangler.team.local.jsonc
```

升级已有团队库先备份，再执行待应用的迁移，不重新执行初始 schema 或 bootstrap。周刊版本需要 `0003_radar_issues.sql`，必须先迁移再发布导航 Worker。迁移仅新增表，回退兼容的旧导航代码时保留周刊数据。样刊由管理员填写年份、周次和网页地址；真实地址不写入仓库。发布命令不运行迁移：

```powershell
npm run deploy -- --identity
npm run deploy
```

项目自己的 GitHub 仓库使用 `origin`，禁止向 `upstream` 推送。推送 `develop` 会执行类型、测试、构建和本地运行时检查；当前 CI 不部署 Cloudflare，也不读取生产凭据。后续启用自动部署时，应明确使用团队版入口。

## 请求日志和审计

导航与身份 HTTP 响应带新生成的 `X-Request-ID`。结构化日志包含服务、规范化路由、方法、状态和耗时；导航验明身份后补充执行者 ID，单条记录维护补充对象 ID。未知路径记为 `other`，不记录请求头、查询串、正文或异常全文。

成功的目录写入与 `team_audit` 在同一事务提交，审计 ID 等于请求 ID。审计表保存执行者、动作、版本和时间；失败或拒绝的请求仅进入运行日志。身份日志记录端点结果，当前不提供独立的成员操作审计表。

配置启用 Workers Logs，并关闭会包含完整请求 URL 的 invocation logs，避免保存 OIDC 查询参数。上线时在控制台核对实际日志；访问日志、WAF、其他 Tail 服务另行检查，不能由此推断已全部脱敏。参见 [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)。

## 备份和隔离恢复

备份集至少包含导航 D1 SQL、身份 D1 SQL、R2 对象及 Content-Type、对应代码/迁移版本。管理员 JSON 版本 2 导出覆盖分类、应用和行业雷达周刊，不含身份、审计、设置和图标正文。旧格式导入保留现有周刊；版本 2 中的周刊列表会整体替换。

在维护窗口暂停目录和账号管理写入，先导出两个数据库，再复制全部图标并校验。图标 key 不变，已有对象不会被应用覆盖；备份期间不要手工删除对象。两库导出不是跨库事务，需记录开始与结束时间。身份登录会产生会话记录，灾难恢复后应撤销旧会话并重新登录。

```powershell
$backupDir = 'D:/ITEINav-backups/本次备份编号'
New-Item -ItemType Directory -Path $backupDir
npx wrangler d1 export DB --remote --config wrangler.team.local.jsonc --output "$backupDir/navigation.sql"
npx wrangler d1 export AUTH_DB --remote --config identity/wrangler.local.jsonc --output "$backupDir/identity.sql"
Get-FileHash -Algorithm SHA256 "$backupDir/navigation.sql", "$backupDir/identity.sql"
```

D1 使用 SQL 导出和 `d1 execute --file` 恢复。保留输出校验和，恢复到新建的隔离空库；完整 SQL 包含表结构，不要再次先运行迁移。参见 [D1 导入和导出](https://developers.cloudflare.com/d1/best-practices/import-export-data/)。

R2 可用受限的 S3 凭据配置 rclone，将对象复制到独立备份位置。另存 `rclone lsjson <源> --recursive --files-only --metadata` 的结果；本地文件系统不一定保存 Content-Type，不能只依赖文件扩展名。恢复时按清单恢复 key、正文和 Content-Type，核对对象数、正文哈希和权限。工具配置参考 [Cloudflare R2 与 rclone](https://developers.cloudflare.com/r2/examples/rclone/) 和 [rclone 元数据](https://rclone.org/docs/#metadata)。

身份库包含密码哈希、客户端和加密私钥。备份应加密保存；原 `BETTER_AUTH_SECRET` 另存于受控密钥保管位置，并与备份版本关联。更换为随机新 secret 不能解开原私钥。备份保留周期、执行频率和异地副本位置在真实上线前确定。

自动本地演练：

```powershell
npm run recovery:team
```

脚本创建一次性 Workers/D1/R2，经业务 HTTP 写入应用与图标，按完整 SQL 和对象清单导出，再销毁源运行器。新运行器从空库恢复，验证目录、指定成员权限、原密码、原用户 ID 和图标字节/类型；还使用原客户端凭据完成新的 OIDC 授权码流程，用原公钥验证新签发令牌，确认加密私钥可用。脚本结束后删除本轮临时备份；它不是生产备份工具，也不证明云端版本回滚。

正式恢复时先对隔离库、隔离 R2 和隔离身份域重复上述验收。恢复过程要保留用户 ID，禁止重新创建同名成员代替身份恢复，否则指定成员权限会失配。确认恢复完整后再切换正式绑定，保留旧资源供复核。

## 代码回滚

记录当前与上一可用 Worker Version ID，先确认旧代码兼容已应用的 schema。先在隔离环境验证旧代码读取恢复数据，再执行版本回滚；回滚代码不会逆向撤销迁移或删除数据。身份和导航分开核对，不能回退至上游单管理员入口。

本地导航代码兼容性演练：

```powershell
npm run recovery:team:rollback
```

该命令要求本地 Git 历史中存在 `723f15f50ed616c426d663623473bb65eb5ede81`，并可运行 `git` 和 `tar`。脚本将此团队版提交导出到临时目录、仅作打包预演，在同一套恢复后的 D1/R2 上替换导航 Worker，验证权限、目录和图标，再以旧代码写入并切回当前代码。它不切换工作分支、不修改云端，也不测试身份 Worker 或前端资源版本回滚。今后新增迁移时，应为当时的上一可用版本重新执行兼容性检查。

```powershell
npx wrangler rollback <上一可用的导航-Version-ID> --config wrangler.team.local.jsonc
```

回滚后再次验证登录、成员权限、目录、图标和数据版本，并对比备份清单。Cloudflare 的版本与绑定回滚限制见 [Workers Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)。不能将 `session` 配置回滚到仅支持 Access 的历史代码；需使用同模式兼容版本。云端回滚仍待独立演练。

## 真实上线验收记录

| 范围 | 必须记录的结果 |
|---|---|
| 身份与两应用 | 清空会话首次登录、打开第二应用不再输入凭据；停用、密码重置和退出后分别测试身份/Access/应用会话 |
| 默认域与预览域 | 导航、身份及样例的默认域和预览域均不能取得受保护内容；直接 API、错误 AUD 和伪造邮箱头拒绝 |
| 正式 Tunnel | 外部网络访问普通 Web 与 Agent；源站绑定 loopback 或受控网段、无公网旁路，Tunnel 最后一条 ingress 返回 404 |
| Agent | SSE 连续消息、WebSocket 双向消息、断线重连及停用后的旧连接关闭；流量直达应用域名 |
| 三类运营商 | 电信、联通、移动分别记录日期、地点、设备/浏览器、场景、尝试次数、成功次数、成功率、延迟样本及失败原因 |
| 运行与恢复 | 登录/管理/图标限流实际 429，私有响应 no-store，请求 ID 可检索，隔离恢复与版本回滚结果 |

Tunnel 配置先用 `cloudflared tunnel ingress validate` 检查，再用 `cloudflared tunnel ingress rule <应用URL>` 检查路由。源站仍需验证可信身份，不能只因为请求来自 Tunnel 就接受客户端自报用户。参见 [Tunnel 配置](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/configuration-file/)。

每个运营商至少分别记录登录、导航加载、应用打开、SSE 和 WebSocket，保存原始延迟样本，再计算中位数及 p95。样本不足或网络不可用时记为未验证，不以本机代理、视口模拟或样例通过替代真实结果。
