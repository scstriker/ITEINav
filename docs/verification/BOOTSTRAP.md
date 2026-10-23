# 启动阶段验证记录

## 环境和基线

日期：2026-10-18（Asia/Shanghai）。初始工作区只有用户方案与规范，没有 Git 仓库。已引入 CF-Navs `5f1b50ac89e77b13ff443eeeb4ddb1dd19b8105b`，保留 Git 历史和许可证，未覆盖用户原文件。

Node.js `22.23.2`，npm `10.9.8`，Python `3.13.3`；使用上游锁文件安装依赖。Wrangler `4.131.1`。

## 验证结果

| 检查 | 结果 |
|---|---|
| `npm ci --no-audit --no-fund` | 按上游锁文件安装成功 |
| `npm test -- --reporter=dot` | 183 个文件、2,133 项测试通过；有上游未 await 断言提示，不影响本次结果 |
| `npm run type-check` | 0 errors，0 warnings |
| `npm run build` | 成功生成前端资产 |
| `npm run smoke` | 109/109 API 断言通过；修正清理重试后完整命令 exit 0 |
| 文档校验 | `python software-development-docs/scripts/validate_docs.py .` 通过 |

首轮 smoke 的功能断言全部通过，但 Windows 文件锁造成临时目录清理 `EBUSY`，命令 exit 2。`scripts/smoke-local.mjs` 增加有界重试后，复跑功能及清理均通过。失败条件先于修复，未新增复述实现的测试。

首轮遗留目录为 `.wrangler/state-smoke-3ea058d4d39c`，仅含一次性测试数据库。自动审批拒绝手动删除，故保留并记录；它不参与构建或提交。

## 真实环境前置条件

首次 `wrangler whoami` 返回登录令牌过期且不能刷新。用户已在本机完成重新登录。Wrangler 可申请的 OAuth scope 不包含 Access 组织和应用管理授权，因此另行创建专用 Token。后续会话到期时，`wrangler whoami` 已成功刷新，无需重新登录。

2026-10-19，用户确认后已创建 `ITEINav Access integration` Token，保存到忽略的本地配置。权限仅限目标账号的 Access 组织/身份源/组 Edit 和 Apps/Policies Edit。Token 验证接口返回 200、`active`，有效期至 2026-10-26 23:59:59（Asia/Shanghai）。密钥未输出、未提交。

新增 Token 后，Access 三个读取接口仍返回 403，错误为 `access.api.error.not_enabled`。控制台确认账号尚未启用 Access。预检现将此情况标为 `access_not_enabled`，避免误报为缺少权限；目标区域及 Tunnel 读取返回 200，Tunnel 与 D1 列表为空。

控制台已到 Zero Trust Free 激活页，标价每月 $0。页面同时要求接受服务条款、隐私政策，并授权按月对超出免费额度的用量扣费。用户明确选择“先不激活，保留当前进度”。两个复选框未勾选，未点击 Activate；未创建本项目的组织、身份源、Access 应用、Worker、D1 或 Tunnel。

只读预检由 `integration/scripts/preflight.mjs` 复现；私有目标、结果和截图保存在忽略文件中。恢复时从套餐激活决定继续，再检查 Token 是否到期。样例不替代未来真实应用、Tunnel 和运营商网络验收。

## 身份和样例的本地证据（2026-10-19）

| 检查 | 结果与范围 |
|---|---|
| 身份 HTTP 测试 | 7 项通过：拒绝公开注册、管理员创建成员、成员越权拒绝、停用及旧会话失效、密码重置、失败登录限流、两个客户端 OIDC 会话复用与 ES256 验签、单次授权码、首次初始化 SQL 恢复 |
| 样例 HTTP 测试 | 6 项通过：伪造头拒绝、签名/issuer/audience/有效期校验、停用拒绝、当前角色与依赖失败关闭、SSE 停用结束 |
| 身份 Workers/D1 smoke | 通过：真实 Workers 运行时、初始 D1 迁移、登录页面、用户名密码、机密客户端无 PKCE 的 OIDC、签名查询续接、no-store |
| 两应用 Workers/D1 smoke | 通过：真实 D1 和跨 Worker RPC、受保护页面、每应用 AUD、SSE、网络 WebSocket，以及停用后旧凭据请求与已打开连接拒绝 |
| 根目录全量测试 | 186 文件、2,146 项通过，包含新增 13 项；保留上游未 await 断言提示 |
| 根项目类型和构建 | 0 errors、0 warnings；前端构建通过 |
| 身份与样例类型、打包预演 | 均通过；打包预演不上传 |

TDD 记录：注册、管理员、OIDC、ID token 邮箱和限流先有失败条件再补配置；样例的有效身份、管理员角色探针和 SSE 测试先失败，再补实现。首次多 Worker smoke 因模块根目录及静态资源适配失败，随后明确模块根目录，小型样例资源改为受鉴权的文本模块。WebSocket 改用真实网络握手，避免以运行器的 fetch 代理代替浏览器握手。最终脚本完整通过。

身份 HTTP 测试使用真实 Better Auth handler 和 SQLite；运行时 smoke 使用真实 D1。两应用 smoke 的外部 Access JWT/JWKS 由本地测试密钥生成。因此上述结果只满足 AC-001/002/003/004/009/017 的本地前置，AC-003 的真实单点登录、AC-009 的 Tunnel、AC-013 的线上入口防绕过、AC-015 的运营商网络仍未执行。

## 团队数据与权限（2026-10-23）

用户明确允许暂缓当前 Cloudflare 验证，继续后续开发，决定见 ADR-004。新团队入口位于 `worker/team/`，未接入旧的匿名读取、安装器或单管理员登录。

| 检查 | 结果与范围 |
|---|---|
| `tests/unit/teamApi.test.ts` | 8 项 HTTP 行为测试通过：身份与停用、成员过滤与写入拒绝、并发 409、原子排序、导入预览与恢复、管理限流、旧路径拒绝、迁移保留及中途存储失败回滚 |
| 根目录全量测试 | 187 个文件、2,154 项通过；后续仅调整旧地址恢复规则，受影响的 8 项再次通过 |
| 类型与前端构建 | 0 errors、0 warnings；上游前端构建成功 |
| `npm run smoke:team` | 真实本地 Workers/D1、身份 RPC、分类/应用写入、并发冲突、导入恢复、源站过滤及停用拒绝通过；外部 Access JWKS 为测试签名 |

TDD 证据：身份请求先返回 503 而测试预期 401；新增目录请求先返回 404；并发编辑先返回两个 404；导入预览先返回 422；超限请求先错误地返回 200。逐步实现后各项通过。补充迁移恢复时，旧内网地址导致导入 422；允许停用且仅管理员可见的旧记录恢复后通过，启用仍要求受控 HTTPS 域名。

本地 Workers 首轮写入被 Miniflare 服务代理的 Origin 规则拒绝。测试地址改为 localhost 后通过，生产同源校验未放宽。此结果支持 AC-004/007/008 的本地服务端行为，不证明真实 Access、浏览器交互或线上入口已经通过。
