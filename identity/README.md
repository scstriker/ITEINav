# 独立身份服务

本模块是 ITEINav 身份阶段的可运行实现。它不修改上游导航的登录入口。实际验收状态见 [待办](../docs/BACKLOG.md)，证据见 [启动记录](../docs/verification/BOOTSTRAP.md)。

当前导航可采用 `AUTH_MODE=session`：身份 Worker 保持私有，通过导航的 `AUTH_SERVICE` 转发同域登录与成员管理，通过 `IdentityDirectory.getAccountBySession(cookie)` 校验签名 Cookie、数据库会话和当前账号。初始化输入增加 `authMode: "session"` 后无需 Access team domain，也不生成 OIDC 客户端。部署步骤见 [运维指南](../docs/guides/OPERATIONS.md)。下文 Access 和 OIDC 配置用于后续跨应用接入。

## 安装和验证

先在仓库根目录执行 `npm ci`，再进入本目录执行 `npm ci`。Node.js 要求沿用根项目。开发工具由根目录提供，身份依赖单独锁定到 Better Auth / OAuth Provider `1.7.10`、jose `6.1.3`。

```powershell
npm test
npm run type-check
npm run smoke
```

`smoke` 在隔离的 Workers 运行时中创建临时 D1、应用迁移，验证登录页面、用户名密码、OIDC ES256、机密客户端和登录续接，然后释放资源。它不访问真实 Access，也不创建云端资源。`npm run build` 仅执行打包预演。

## 首次初始化

复制 `bootstrap-input.example.json` 为 `bootstrap-input.local.json`，填写身份 HTTPS 地址、Access team domain、管理员用户名和邮箱。在本目录执行：

```powershell
npm run bootstrap -- bootstrap-input.local.json
```

脚本仅生成本地 `bootstrap.local.sql` 和 `bootstrap.local.json`，不会上传。前者含首次管理员密码哈希和机密客户端记录；后者含随机初始密码、`BETTER_AUTH_SECRET` 和 OIDC 客户端凭据。输出已存在时拒绝覆盖；SQL 只供空身份库首次安装，不用于升级。文件受 Git 忽略，不能提交或公开分享。

本地启动前，先设置 `.dev.vars` 中的 `BETTER_AUTH_SECRET`，并保持与生成的凭据一致；应用迁移和初始化 SQL：

```powershell
npx wrangler d1 migrations apply AUTH_DB --local --config wrangler.jsonc
npx wrangler d1 execute AUTH_DB --local --config wrangler.jsonc --file bootstrap.local.sql
npm run dev
```

本地 HTTP 登录地址由 `wrangler.jsonc` 的 `AUTH_URL` 决定，默认 `http://localhost:8789/sign-in`。HTTPS bootstrap 中的客户端回调用于云端 Access，完整本地 OIDC 流程请用自动 smoke。首次真实部署顺序见 [云端联调](../integration/README.md)。不提供匿名管理员初始化 HTTP 接口。

## 已实现的端点

| 端点 | 用途与权限 |
|---|---|
| `GET /sign-in` | 用户名密码登录页面；不开放注册 |
| `GET /admin` | 成员管理页面；数据与操作均需管理员身份会话 |
| `GET /logout` | 撤销身份会话；session 模式回登录页，Access 模式进入导航 Access 退出地址 |
| `POST /api/auth/sign-in/username` | 登录；每 IP 每 60 秒最多 5 次 |
| `GET /api/auth/get-session` | 当前身份会话 |
| `POST /api/auth/sign-out` | 退出身份会话 |
| `POST /api/auth/admin/create-user` | 管理员创建成员；在 `data.username` 填写用户名 |
| `POST /api/auth/admin/set-user-password` | 管理员重置密码；`userId`、`newPassword` |
| `POST /api/auth/admin/revoke-user-sessions` | 管理员撤销指定用户全部身份会话 |
| `GET /api/auth/admin/list-users` | 管理员分页读取成员 |
| `POST /api/auth/admin/set-role` | 管理员分配角色 |
| `POST /api/auth/admin/ban-user`、`unban-user` | 管理员停用或恢复用户 |
| `GET /api/auth/.well-known/openid-configuration` | OIDC 元数据；真实端点以返回值为准 |
| `GET /api/auth/jwks` | ES256 公钥 |
| `GET /api/auth/oauth2/authorize`、`POST /api/auth/oauth2/token` | 授权码流程与客户端认证 |

JSON 管理接口要求管理员 Cookie 和同源请求，响应遵循 Better Auth；没有套用导航的业务包装。密码重置不会自动清除旧会话，需紧接调用 `revoke-user-sessions`；Access 会话撤销仍要另行验证。生产登录和必要 OIDC 端点不能放在依赖自身的 Access 策略后面。

`IdentityDirectory.getAccountByEmail(email)` 是仅供 Worker service binding 使用的命名 RPC 入口，返回稳定 ID、用户名、邮箱、角色和启用状态。没有同名公开 HTTP 接口。账号查询直接读身份 D1，不缓存停用状态。

`IdentityDirectory.listAccounts(actorId)` 供导航的指定成员表单使用，再次从身份库核验调用者为启用的管理员，只返回 ID、用户名和启用状态，最多 1000 人。成员管理页按 50 人分页，可创建、调整角色、停用、重置密码及撤销会话。重置密码后自动调用会话撤销，若撤销失败则明确显示部分完成，避免误报成功。

生产配置的 `NAV_URL` 应为导航正式 origin，用于退出后清除导航的 Access 会话。导航 Worker 的 `AUTH_URL` 应与本服务一致。此流程不等于撤销所有第三方应用会话，仍需真实联调。

## 约束

公开注册、邮箱登录、动态客户端注册和通用 JWT `/token` 端点均关闭。OAuth 默认要求 PKCE；bootstrap 仅对 Cloudflare 的机密客户端关闭 PKCE，仍要求客户端密钥、精确回调和单次授权码。Cookie 缓存关闭，身份会话最长 8 小时。应用不能只看邮箱头，也不能只看旧 JWT 中的角色。

`migrations/0001_identity.sql` 是初始迁移。`npm run schema` 仅用于尚未应用的初始模式生成；上线后必须新增迁移，不能覆盖已应用的文件。签名私钥在身份 D1 中加密保存，备份恢复同时需要相应的 `BETTER_AUTH_SECRET`。

## 批量开户与邮箱找回

由身份 Worker 发起事务邮件。配置已验证 Resend 发信地址 `RESEND_FROM`，并给身份 Worker 写入 `RESEND_API_KEY` 与本批的 `MEMBER_INITIAL_PASSWORD` secret。发布身份 Worker 前先应用身份库增量迁移。部署及投递验证顺序见 [运维指南](../docs/guides/OPERATIONS.md#批量成员上线)。

名单是 JSON 数组，条目包含 `name`、`username`、`email`。在身份目录执行 `npm run provision:members -- members.local.json` 可校验本地名单。传入正式 origin 后预检已有账号，再加 `--apply` 创建待激活账号。这两种远端操作从进程环境读取 `ITEINAV_ADMIN_USERNAME` 和 `ITEINAV_ADMIN_PASSWORD`。名单、初始口令和管理员凭据保存在忽略的本地文件或进程环境中。

待激活成员使用正常登录入口的用户名和初始口令，按提示查收预先登记邮箱的验证码。设置个人密码后重新登录。已验证邮箱可从登录页的“忘记密码？”申请验证码。正式导入匹配到已有普通成员时，管理员同时批准名单所列的当前邮箱，成员可在找回时完成邮箱验证。新设密码须为 8 至 128 位，至少包含一个英文字母和一个数字。邮件验证码有效期为 10 分钟。开户和批准已有邮箱时不发邮件。
