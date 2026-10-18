# 两个联调应用与 Cloudflare 接入

本目录提供普通 Web 页面和 Agent WebUI 测试页。Agent 回复是固定回显，不调用模型；用途是验证身份和 SSE/WebSocket。两者是独立应用入口，导航不会代理流消息。

## 本地验证

先在根目录、`identity/`、本目录分别执行 `npm ci`。在本目录运行：

```powershell
npm test
npm run type-check
npm run smoke
```

smoke 启动身份、Web、Agent 三个真实 Worker 和临时 D1，使用 service binding 读取当前账号。只有外部 Access 签名和 JWKS 使用测试密钥；WebSocket 用真实网络连接通过本地测试入口进入 Agent Worker。覆盖受保护页面、不同应用 audience、SSE、WebSocket，以及管理员停用后 HTTP 和旧连接拒绝。不能据此标记真实 Access、Tunnel 或国内网络通过。

样例页面很小，HTML/CSS/JS 作为文本模块随 Worker 打包，所有路径先鉴权。`public/demo.js.txt` 的内容通过 `/demo.js` 返回。样例没有公开资源或另一个认证入口。

## 云端只读预检

复制 `cloudflare.example.json` 为 `cloudflare.local.json`，填写目标账号、域名区域和三个子域名，然后运行：

```powershell
npm run preflight -- cloudflare.local.json
```

脚本只读取区域、Zero Trust 组织、身份提供方、Access 应用和 Tunnel 列表。一般请求使用环境变量 `CLOUDFLARE_API_TOKEN` 或当前 Wrangler OAuth；Access 请求可单独使用本地文件的 `apiToken`，从而只补充 Access 权限。输出检查名称、状态码及已识别的阻塞原因，详情写到忽略文件 `preflight.local.json`，不输出凭据。退出码 2 表示有前置条件未满足。

若 Wrangler OAuth 已到期，先运行 `npx wrangler whoami` 让 Wrangler 刷新会话，再重跑预检。401 通常表示凭据无效。403 需要看具体原因：`access_not_enabled` 表示账号尚未启用 Access，不能仅凭 403 判定 Token 缺少权限。此时应先在控制台查看开通条件；套餐激活若包含服务条款或超额收费授权，需要用户决定。

Wrangler 登录不包含 Access 管理权限时，额外的 API token 需要限定到目标账号的 `Access: Organizations, Identity Providers, and Groups Edit`、`Access: Apps and Policies Edit`。创建正式 Tunnel 还需要 `Cloudflare Tunnel Edit`，创建对应 DNS 记录需要目标区域的 `DNS Edit`。界面中的 Edit 在 API 文档中也可能写作 Write；按实际操作选择权限。账号部署继续使用已有 Wrangler 授权。凭据放环境或忽略的本地配置，不发到聊天里。

## 待创建资源和顺序

| 资源 | 建议名称 / 示例 | 用途 |
|---|---|---|
| 身份 D1 | `iteinav-identity` | 独立保存用户、会话、密钥和客户端 |
| 身份 Worker | `iteinav-identity`，`auth.example.com` | 公开登录和必要 OIDC 端点 |
| OIDC 连接 | `ITEINav` | Access 使用身份 Worker |
| Access 应用 | `ITEINav sample web`、`ITEINav sample agent` | 分别保护两个应用域名 |
| Web Worker | `iteinav-sample-web`，`web.example.com` | 普通应用身份验证 |
| Agent Worker | `iteinav-sample-agent`，`agent.example.com` | 流消息和 WebSocket 验证 |
| 正式 Tunnel | 后续接入内网源站时配置 | 不把 Worker 样例当成 Tunnel 已验证 |

1. 完成预检，取得 Zero Trust `team.cloudflareaccess.com`。域名和账号只记在本地配置。不要把身份域放进依赖该身份服务的 Access 策略，避免登录循环。
2. 创建空身份 D1；复制 `identity/wrangler.jsonc` 为同目录 `wrangler.local.jsonc`，填写 `account_id`、真实数据库 ID、HTTPS `AUTH_URL` 和 custom domain `routes`。保留 `workers_dev: false`、`preview_urls: false`。
3. 按 [身份服务说明](../identity/README.md) 生成 bootstrap。使用本地配置执行 D1 远端迁移，再执行 bootstrap SQL；通过 `wrangler secret put BETTER_AUTH_SECRET --config wrangler.local.jsonc` 输入生成的 secret。先打包预演，再部署身份 Worker。不要重新生成另一套 secret。
4. 读取身份服务 OIDC discovery。在 Access 添加 Generic OIDC，填入 bootstrap 客户端 ID/密钥和 discovery 给出的 authorize/token/JWKS URL。回调必须是 `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`；scope 为 `openid profile email`。
5. 为 Web、Agent 各建一个 Self-hosted Access 应用，设置具体域名、ITEINav 登录方式和允许的测试成员。每个应用取得自己的 AUD；不要用 Bypass 或 Service Auth 代替用户登录测试。
6. 复制本目录配置为 `wrangler.local.jsonc`；各环境填写 `PUBLIC_ORIGIN`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD` 和 custom domain `routes`，绑定身份 Worker 的 `IdentityDirectory`。分别以 `--env web` 和 `--env agent` 打包预演、部署。默认配置缺少 Access 参数，会拒绝所有请求。
7. 完成下面的真实验收后，再接正式 Tunnel 和内网应用。进入下一业务阶段前，以 [AC 定义](../docs/ACCEPTANCE.md) 的真实身份和网络门槛为准。

以上命令中的远端迁移和部署是后续操作说明，本次本地构建不会执行这些动作。尚未接入本项目的 CI 自动部署。

## 真实验收记录项

| 场景 | 需要保留的证据 |
|---|---|
| 清空会话，登录第一个应用，再打开第二个 | 首次登录及第二次不再输密码的浏览器结果；不能只验证协议签名 |
| 匿名、错误 AUD、伪造头、默认域和预览域 | 响应状态和受保护内容未泄露 |
| 管理员停用成员 | 新登录、旧身份会话、旧 Access 会话、两个应用请求、SSE 和 WebSocket 的结果与耗时 |
| 重置密码与退出 | 旧密码和旧身份会话结果；单独记录 Access 会话是否仍有效 |
| 正式 Tunnel 与真实 Agent | 源站绕过检查、持续流消息/双向消息和断线重连 |
| 电信、联通、移动 | 各场景次数、成功率、延迟和失败原因 |

样例 `/api/me` 直接返回 `{id, username, role, app}`，`/api/admin` 是只读角色探针；不是导航业务接口。成员访问管理员探针得到 403。SSE 每秒一条、每连接最多 60 条；WebSocket 只接受同源文本，长度上限 4096。长连接每秒重新检查账号和 JWT 到期时间；依赖故障也会结束连接。该轮询频率用于短期联调，长期运行前需评估资源消耗。

## 参考

- [Cloudflare Generic OIDC](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/)
- [Access JWT 校验](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
- [Cloudflare API 权限](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)
