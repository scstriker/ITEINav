# ITEINav 批量开户、首次激活与邮件找回比选

调研日期为 2026-12-14。范围包括本次 15 位成员的一次性开户、用统一初始口令启动首次激活、验证预先登记的邮箱、设置个人密码后开放导航，以及日后的邮箱找回。通过关键词检索公开 GitHub 仓库，优先核对与项目架构相近的代码、已有成熟身份系统和实际应用的批量开户流程。以下是可核验且具有代表性的候选，公开索引的覆盖范围会变化。

## 结论

保留现有 Better Auth、身份 Worker 和身份 D1，由身份 Worker 统一处理首次激活和邮箱找回。有 Workers Paid 且控制台可开通 Email Sending 时，优先用 Cloudflare 原生发信。仍在 Workers Free 且希望维持零新增套餐费时，优先用 Resend Free。单位已有获准的事务邮件服务时也可以复用。邮件渠道负责投递，激活和业务访问门禁由 ITEINav 服务端执行。账户套餐、发信域控制权、两个收件域的实际投递均待验证。

## 发信方案

| 方案 | 费用及前提 | 接入及运维 | 适用条件 |
| --- | --- | --- | --- |
| Cloudflare Email Sending（Beta） | Workers Paid 起价 5 美元/月，全账号每月含 3,000 封外发，超出每千封 0.35 美元。Workers Free 只发到已在 Cloudflare 账户验证的目的地址 | 在 Cloudflare DNS 上开通发信子域，身份 Worker 用 `send_email` binding 发出。支持分析与队列事件，可跟踪投递和退信。发信子域的退信 MX 使用 `cf-bounce` 子域 | 已有 Paid，且可接受 Beta。可减少额外服务账号和发信 API 密钥管理 |
| Resend API | 独立注册，验证获准使用的发信域。Free 每月 3,000 封，每日 100 封 | 由身份 Worker 用 HTTPS 调 API，发信专用 API key 保存在 Worker secret。API 发信幂等窗口为 24 小时，可查投递、延迟和退信事件 | Workers Free 要为名单收件人发送且希望维持零新增套餐费，或已有 Resend 发信域 |
| 单位现有事务邮件服务 | 取决于单位已有服务和授权 | 用服务支持的 HTTP API 或现有获准的邮件网关接入同一个发信接口，核对投递日志和退信处理 | 确认已有渠道允许应用发信，并可测试两个收件域 |

Cloudflare 有两条相关路径。原生产品叫 Email Sending，支持事务发信，目前为 Beta。Cloudflare 的 Resend 教程演示由 Worker 调用独立的第三方 Resend 服务。Cloudflare Email Routing 用于入站转发，Free 的已验证目的地址限制主要适合少量开发测试。建议为生产发信设单独的子域，在该子域下配置 SPF、DKIM、DMARC 和退信 MX。 [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) · [Cloudflare Workers 发信 API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/) · [发信子域](https://developers.cloudflare.com/email-service/configuration/subdomains/) · [发信事件](https://developers.cloudflare.com/changelog/post/2026-07-15-event-subscriptions/) · [邮件定价](https://developers.cloudflare.com/email-service/platform/pricing/) · [Workers 定价](https://developers.cloudflare.com/workers/platform/pricing/)

Resend 的 Cloudflare 示例仅覆盖 Worker 发信接入。正式启用前应使用已验证域名，API key 限制为发信权限并尽可能绑定到专用域。重试同一发送操作时复用幂等键，应用自身仍负责验证码冷却、重发和失效。 [Cloudflare 的 Resend 教程](https://developers.cloudflare.com/workers/tutorials/send-emails-with-resend/) · [Resend 官方 GitHub 示例](https://github.com/resend/resend-cloudflare-workers-example) · [Resend 定价](https://resend.com/pricing) · [域名验证](https://resend.com/docs/dashboard/domains/introduction) · [API Key 权限](https://resend.com/docs/dashboard/api-keys/introduction) · [发信幂等](https://resend.com/docs/dashboard/emails/idempotency-keys) · [邮件事件](https://resend.com/docs/webhooks/event-types)

发信服务后台可能留存包含验证码或链接的邮件。Cloudflare 新开通的发信域默认开启 Email Preview，邮件预览约保留 7 天，建议在使用真实激活邮件前关闭。Resend 公布的 Free、Pro、Scale 邮件和日志留存期为 30 天，因此应限制控制台访问权限。验证和找回邮件关闭链接点击、打开追踪，应用日志只记送达状态和内部标识。 [Cloudflare Email Preview](https://developers.cloudflare.com/email-service/configuration/domains/#email-preview) · [Resend 数据留存](https://resend.com/security/gdpr) · [OWASP 找回指引](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)

## GitHub 实现比选

| 仓库 | 核对到的能力 | 对 ITEINav 的取舍 |
| --- | --- | --- |
| `better-auth/better-auth` v1.7.10 | 管理员逐个创建账号，用户名密码登录可检查 `emailVerified`，核心找回有邮件回调、有效期、消费令牌与会话撤销选项，也可选邮件 OTP | 与现有版本一致。复用创建和找回能力，补每账号的首次激活状态、批量导入，以及提交新密码前的服务端门禁。[管理 API](https://github.com/better-auth/better-auth/blob/v1.7.10/packages/better-auth/src/plugins/admin/routes.ts) · [用户名登录](https://github.com/better-auth/better-auth/blob/v1.7.10/packages/better-auth/src/plugins/username/index.ts) · [找回](https://github.com/better-auth/better-auth/blob/v1.7.10/packages/better-auth/src/api/routes/password.ts) · [密码和会话](https://github.com/better-auth/better-auth/blob/v1.7.10/packages/better-auth/src/utils/password.ts) · [邮件 OTP](https://github.com/better-auth/better-auth/blob/v1.7.10/packages/better-auth/src/plugins/email-otp/routes.ts) |
| `FlareStarter/flarestarter`、`oscabriel/better-cloud` | 前者演示 Better Auth 的验证和重置邮件回调，后者演示 Better Auth、Cloudflare Workers、D1 和 Resend 邮件 OTP | 用来参考发信与 Worker 接线。两者的示例均未覆盖本批预建成员的两步激活规则。[FlareStarter 认证源码](https://github.com/FlareStarter/flarestarter/blob/446571d2d7312e7f86bf25fced154a9d5e79abb7/src/features/auth/auth.server.ts) · [better-cloud](https://github.com/oscabriel/better-cloud) |
| `vsamarth/sveltestack`、`kriasoft/react-starter-kit`、SvelteKit 示例 | 前两项在源码中为验证和找回接入 Resend。`sveltestack` 开启验证后自动登录。`nomideusz/sveltekit-better-auth-starter` 和 `joachimchauvet/modernstack-saas` 也提供 SvelteKit 邮件与表单参考 | 复用表单和回调写法。ITEINav 须等个人密码设置成功后才允许建立业务会话。[Sveltestack 源码](https://github.com/vsamarth/sveltestack/blob/9c86320d4d0568c47e44b6f2c6f92feb4c5b5c65/src/lib/server/auth/index.ts) · [Kriasoft 源码](https://github.com/kriasoft/react-starter-kit/blob/dbdb0d4991bbaae1671ff62180089f2733dd406a/apps/api/lib/auth.ts) · [SvelteKit Better Auth Starter](https://github.com/nomideusz/sveltekit-better-auth-starter) · [ModernStack SaaS](https://github.com/joachimchauvet/modernstack-saas) |
| `keycloak/keycloak` | 管理员可设临时密码，触发 `UPDATE_PASSWORD`，另有 `VERIFY_EMAIL` 必须操作、邮箱找回和管理员创建 API | 最接近要求的成熟实现。可借鉴登录完成前必须处理操作的方式，实际迁移会增加独立身份服务及 OIDC、用户和会话的接入工作。如果评估迁移，需验证两个必须操作的顺序及所有入口的约束。[临时密码](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/services/resources/admin/UserResource.java) · [邮箱验证](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/authentication/requiredactions/VerifyEmail.java) · [邮箱找回](https://github.com/keycloak/keycloak/blob/main/services/src/main/java/org/keycloak/authentication/authenticators/resetcred/ResetCredentialEmail.java) |
| `goauthentik/authentik` | 有邀请码、邮箱验证注册及邮件恢复的流程蓝图，可把邮件验证、收集新密码和写入账号作为阶段配置 | 适合已经运行 authentik 或计划统一多应用身份的团队。当前要额外搭建身份服务，并为预建用户配置相应流程。[注册和恢复蓝图](https://github.com/goauthentik/authentik/tree/main/blueprints/example) · [邀请配置](https://docs.goauthentik.io/users-sources/user/invitations/) |
| `zitadel/zitadel` | 支持邀请设置认证方式、首次改密、邮件验证和 SCIM 批处理 | 值得在统一部署组织账号时评估。登录 V1/V2 流程有区别，切换身份系统前需验证选中版本对临时口令和邮箱步骤的处理。[成员开通](https://zitadel.com/docs/guides/integrate/onboarding/end-users) · [初始凭据配置](https://github.com/zitadel/zitadel/blob/main/cmd/setup/steps.yaml) · [SCIM API](https://github.com/zitadel/zitadel/blob/main/apps/docs/content/apis/scim2.mdx) |
| `logto-io/logto`、`supabase/auth` | Logto 有用已核验联系方式找回的流程。Supabase 有管理员邮箱邀请和自助找回端点，主要围绕邮箱和 JWT | 可以参考恢复流程与投递行为。若整体采用，需要重新接入用户名登录、项目权限和会话。 [Logto 找回流程](https://github.com/logto-io/logto/blob/master/end-user-flows/forgot-password-flow.md) · [Supabase 邀请源码](https://github.com/supabase/auth/blob/master/internal/api/invite.go) · [Supabase 找回源码](https://github.com/supabase/auth/blob/master/internal/api/recover.go) |
| Gitea、Mattermost | Gitea 管理员 CLI 支持下次登录必须改密。Mattermost 提供批量迁移后进行邮件重置的做法，且其迁移流程把导入邮箱标为已验证 | 分别参考强制改密和批量操作。ITEINav 导入后为待激活状态，验证由邮箱持有人完成。[Gitea 创建用户源码](https://github.com/go-gitea/gitea/blob/16ea70ec5408393d30060d9fff12d3012be0eb6e/cmd/admin_user_create.go) · [Gitea 登录检查](https://github.com/go-gitea/gitea/blob/16ea70ec5408393d30060d9fff12d3012be0eb6e/routers/common/auth.go) · [Mattermost 迁移步骤](https://github.com/mattermost/mattermost/blob/master/docs/main/administration-guide/onboard/migrate-from-slack.mdx) |

## 在 ITEINav 落地

1. **预检、再创建。** 用忽略的本地名单走管理员脚本，对账用户名、邮箱和当前账号，列出新增、已存在和冲突。新增用户以普通成员身份进入待激活状态。重跑时只跳过身份匹配的已创建条目，发生冲突就单独列出，避免改写既有账号。成员管理当前仍用单用户接口。[身份管理端点](../../identity/README.md#已实现的端点)
2. **统一口令只能启动激活。** 仅本批待激活账号可用预定初始口令启动邮件挑战，发送目标固定为导入登记的邮箱。此步只拿到有效期短、限激活用途的凭据，不签发可访问业务的会话。待激活状态在服务端拦截导航和业务 API，同时覆盖当前的身份会话查询边界。只开启 `requireEmailVerification` 会留下验证邮箱后到修改共享口令前的窗口，也可能影响现有账号。 [身份配置](../../identity/src/auth.ts) · [会话查询](../../identity/src/index.ts) · [业务鉴权](../../worker/team/app.ts)
3. **邮箱证明和首次设密一起完成。** 推荐邮件一次性验证码，可规避企业邮件扫描器自动预取链接。若用链接，打开 GET 只显示页面，用户明确提交新密码时才兑换。每个挑战绑定账号、当前登记的邮箱和用途，短期有效，有验证次数、发送冷却和按 IP／账号限流。并发或失败时，账号只有在新密码写入、邮箱证明被消费后才可进入激活状态，同时使初始口令和旧的激活挑战失效。激活完成后重新用个人密码登录。 [邮件预取案例](https://supabase.com/docs/guides/auth/auth-email-templates#email-prefetching) · [OWASP 邮箱验证](https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html)
4. **激活与找回有各自的入口。** 已激活、未停用账号用已验证邮箱找回，页面统一显示提交结果。找回凭据单次有效、短期过期，重置后注销旧会话并作废未用的旧找回凭据。待激活账号使用首次激活流程。验证锁定规则还应覆盖直接调用 Better Auth 路由，以及可能生成正常会话的通用邮件登录入口。对未改动的既有账号维持原有登录。 [OWASP 密码找回指南](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) · [Better Auth 重置源码](https://github.com/better-auth/better-auth/blob/v1.7.10/packages/better-auth/src/api/routes/password.ts)
5. **验收后导入。** 在隔离 D1 测试待激活身份直接访问导航和 API、重发、错码或过期、并发重复提交、旧口令失效和找回后旧会话失效。额外验证成员已打开验证链接或通过验证码、但未提交新密码就离开时，另一浏览器输入统一初始口令仍只能进入激活页。正式批量导入前，各选一个获准的测试邮箱覆盖两个收件域，验证到件、激活、找回和管理员可见的退信结果。站点侧用有限状态和发送记录区分未发送、已尝试、发送被接受和实际投递。

本次仅完成调研和比选，线上套餐、域名绑定和邮件到达情况未做实测。未改动认证代码，未创建生产账号，未部署或发送邮件。
