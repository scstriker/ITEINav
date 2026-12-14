# ITEINav 技术设计

## 1. 系统概述

本项目在 CF-Navs 固定版本上增量开发。需求见 [PRD.md](PRD.md)，执行顺序见 [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)。本文明确区分已存在代码与目标结构。

## 2. Existing Architecture

基线为 `5f1b50ac89e77b13ff443eeeb4ddb1dd19b8105b`（CF-Navs 0.8.3）。源码使用 Svelte 5、Vite 7、TypeScript 5 和 Hono；精确依赖以 `package-lock.json` 为准。部分上游概览中的 Svelte 4、Vite 5 描述已落后于锁文件。

| 路径 | 当前职责 |
|---|---|
| `src/App.svelte`、`src/views/` | 导航、登录和单管理员后台 |
| `src/lib/api.ts`、`dataService.ts` | HTTP 客户端、聚合读取和本地快照 |
| `worker/index.ts`、`worker/routes/` | Hono 路由、安装器、公开读取、管理员维护 |
| `worker/middleware/auth.ts` | 单管理员 Bearer JWT、KV 撤销状态及短期内存缓存 |
| `worker/lib/db/`、`schema.sql` | D1 分类、书签、设置、导入及排序 |
| `shared/` | 前后端类型和规则 |
| `public/sw.js` | 静态资源与既有缓存策略 |
| `wrangler.toml` | 一个 Worker、D1、KV 和静态资产 |

现有数据由 D1 持有，KV 保存限流及撤销记录。用户表、成员角色、R2 上传、Better Auth 和 Access JWT 校验均不属于上游能力。上游允许公开首页和部分图标，且支持自定义脚本；这些边界不能直接作为私有团队版的生产配置。

## 3. 目标架构

ADR-005 增加当前优先部署的自身会话模式：导航 Worker 将登录页面和 `/api/auth/` 转发到无公开域名的身份 Worker；身份 RPC 验证同域签名 Cookie、数据库会话和账号当前状态。`AUTH_MODE=session` 与 `ICON_STORAGE=d1` 显式启用，原 Access 架构作为后续接入模式保留。

后续 Access 模式中，浏览器通过 Access 进入导航与业务 API；独立身份 Worker 提供用户名密码及 OIDC。身份登录和 OIDC 端点不能放在依赖自身的 Access 策略后面。内网应用通过各自域名进入 Access 和正式 Tunnel。

身份 Worker 独占身份 D1；导航 Worker 独占业务 D1。图标支持 R2 或显式选择的 D1 存储。Access 模式的业务请求先校验 JWT 的签名、issuer、audience 和有效期，再查询当前账号状态与角色。两种模式均不能信任浏览器自报的角色或邮箱头。

## 4. 数据流与状态

自身会话模式中，浏览器持有签名的 HttpOnly Cookie；每次受保护请求都经身份 RPC 读取有效数据库会话与当前账号。Access 模式中，用户登录身份服务后由 Access 完成 OIDC 授权码交换并颁发入口会话。业务 API 将可信身份映射到稳定用户 ID，过滤可见应用；写入还要求管理员角色。账号停用的即时校验不使用旧的 15 秒管理员缓存。

导航点击只发生浏览器跳转。SSE、WebSocket、上传和模型请求进入目标应用。身份会话复用不等于应用已接入身份，也不等于应用具有用户数据隔离。

## 5. 接口与存储

已有接口见上游 `docs/reference/API_CONTRACT.md`；新增目标契约见 [API.md](API.md)。模型、迁移边界见 [DATA_MODEL.md](DATA_MODEL.md)。增量迁移不覆盖原 `schema.sql`，不在应用版本回滚时自动撤销数据迁移。

## 6. 错误与观测

新接口使用明确的 HTTP 状态：401 未认证、403 无权限或停用、409 版本冲突、422 校验失败、429 限流、503 依赖不可用。私有响应设 `Cache-Control: no-store`。记录操作类型、结果与请求 ID；不记录密码、Token、Cookie 或完整授权码 URL。

`shared/requestLog.ts` 为导航与身份生成 `X-Request-ID` 和结构化请求日志，已知路由归一化，未知路径记为 `other`。成功目录写入沿用请求 ID 作为审计 ID；Cloudflare invocation logs 默认关闭，避免自动保存完整 URL。

## 7. 身份验证实施边界

`identity/` 是独立身份验证模块，固定 Better Auth 与官方 OAuth Provider 版本。先通过真实 HTTP handler 的登录、OIDC 和停用测试，再验证 Workers/D1 运行兼容性。该模块的本地结果不证明 Cloudflare Access 或实际 WebUI 兼容。

身份插件使用 ES256。当前官方实现由 `@better-auth/oauth-provider` 提供 OIDC；此包仍属于方案指定的 Better Auth，不另选身份框架。

已实现用户名密码、管理员创建/重置/停用、公开注册拒绝、数据库限流、OIDC 授权码与单次兑换、初始管理员和客户端的离线 SQL 准备。身份数据由独立 D1 持有；`IdentityDirectory` 命名 RPC 入口供其他 Worker 查询当前账号，不暴露公开查询 HTTP 接口。操作入口见 [identity/README.md](../identity/README.md)。

`integration/` 包含普通 Web 和 Agent 两个 Worker 样例。两者校验 RS256 Access JWT，再通过 RPC 查询账号；角色以数据库为准。Agent 提供有限 SSE 和 WebSocket 回显，连接期间每秒复核账号与凭据到期状态。样例页面随 Worker 打包并先鉴权，未接入导航业务。真实资源、接入步骤及样例限制见 [integration/README.md](../integration/README.md)。

## 8. 部署和技术限制

团队数据 API 已在 `worker/team/` 实现，复用上游分类/书签表、分类层级校验、URL 协议规则和分块排序 SQL。团队迁移增加应用属性、全局版本、原子写入断言、审计及限流表。HTTP 测试使用真实 SQLite；`npm run smoke:team` 使用真实本地 Workers/D1 和身份 RPC，只模拟外部 Access JWKS。配置缺失时返回 503。

团队入口已接入 `src/team/` 的 Svelte 页面，使用 `vite.team.config.ts` 构建到 `dist-team/`。导航和后台复用上游分类树、Sortable action 与排序队列；不加载旧安装器、自定义脚本、Service Worker 或私有快照。`npm run build` 同时构建上游回归资产与团队资产。`npm run deploy` 使用经检查的团队本地配置，`--identity` 选择身份 Worker；旧上游部署工具仅保留作参考。

前端直接引入 ITEI tokens、本地 Logo 和 Tabler Svelte 图标。分类、搜索、内外网筛选、管理表单、拖拽、指定成员与导入预览均已接入。私有数据只在内存保存，主题偏好可保存在 localStorage。图标正文按配置由 D1 或 R2 提供，读取时校验应用可见范围；抓取只允许部署维护者配置的可信公网域名。

身份服务增加同源成员管理页，以及再次检查管理员身份的 `IdentityDirectory.listAccounts` RPC。密码重置页面连续调用密码更新和会话撤销；第二步失败会明确提示重试。

批量创建的成员由身份 D1 的 `member_pending` 管理。身份 Worker 通过 Resend 发出限时验证码，初始口令只用于发起激活。D1 批处理在同一事务中消费验证码、写入 Better Auth 个人凭据、解除待激活状态和撤销会话。邮箱找回面向当前已验证的邮箱，也支持名单匹配的已有普通成员在找回时完成验证。后者由 `member_recovery_allowed` 绑定其当前邮箱，成功后清除授权并记录邮箱已验证。

`npm run preview:team` 启动本机预览。入口仅绑定 loopback，Access JWT 为运行器生成的测试签名，业务、身份、静态资源和 R2 使用真实本地 Workers 运行时。Miniflare 5 的静态资源磁盘名称在多 Worker 间重复，运行器用临时合并目录规避；生产配置保持两个独立目录。

当前导航部署范围已按 ADR-005 调整。AC-003、AC-009 等真实 Access/Tunnel 验证用于后续跨应用接入，不再阻塞自身会话导航；正式资源与验证状态见 BACKLOG 和运行记录。

`npm run recovery:team` 导出完整本地 D1 SQL 与 R2 对象后，在另一空运行器恢复并通过 HTTP 验证身份、权限和图标。生产备份、代码回滚及真实验收步骤见 [运维指南](guides/OPERATIONS.md)，当前未执行云端版本回滚。

`npm run smoke:team:session` 使用真实本地 Workers、身份会话和 D1 图标验证直接登录模式。`IdentityDirectory.getAccountBySession` 不缓存角色和停用状态。D1 图标通过 `worker/team/iconStore.ts` 与 R2 共用上传和读取权限，不改变外部图标 URL。

## 9. 导航与行业雷达

应用导航保留分类树与搜索；正文去掉重复的分区标题和统计行，搜索下方直接展示应用或周刊。应用入口显示 favicon、名称及图标左下角的“内／外”标记。标记来自应用的网络类型，不表示实时连通状态。网格在桌面、窄屏均为三列；数据库和后台资料继续保留。新建应用未指定图标时，服务端只向 `ICON_FETCH_HOSTS` 允许的域名请求 `/favicon.ico`；失败不阻止保存，成员浏览时不请求外部图标站。

`Welcome.svelte` 静音播放 `src/team/assets/welcome.mp4`，使用用户提供的原始字节，不转码。视频约 5.04 秒、897,227 字节，按原始比例完整显示，播放结束或跳过后进入导航。加载失败、自动播放被阻止或等待超过 10 秒时直接进入。视频作为受鉴权静态资产打包，免播时不挂载视频，也不下载视频正文。

`App.svelte` 在账号与目录读取成功后检查浏览器的 `iteinav-welcome-seen-at` 时间戳；7 天内不重播，也不延长免播期。判断不使用 IP，不按账号分开记录；更换视频继续保留现有免播记录。减少动态效果时直接进入；清除站点数据、换浏览器或禁用存储后，无法保留跨访问的免播记录。

行业雷达是左侧固定栏目，使用独立 `radar_issues` 表。`shared/radar.ts` 统一期号格式、搜索及倒序规则；`RadarCover.svelte` 为列表和管理预览提供相同的竖版封面，每期只替换年份、周次。封面不依赖 PDF、截图或图片生成服务。周刊链接通过管理接口维护，不将真实发布地址写入迁移。

周刊与应用共用目录版本、管理权限、审计和写入事务。版本 2 导入同时替换分类、应用和周刊；版本 1 与 NavSphere 预览保留旧版本标识，提交时保留现有周刊。代码回滚保留新增表，旧代码仍可读取原有应用数据。

## 10. 决策与来源

- [ADR-001](decisions/ADR-001.md)：CF-Navs 二开与技术栈例外。
- [ADR-002](decisions/ADR-002.md)：NavSphere 交互复用边界。
- [ADR-003](decisions/ADR-003.md)：统一身份及 Cloudflare 部署结构。
- [Cloudflare Generic OIDC](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/)：回调和签名算法。
- [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider)：OIDC 提供方插件。
