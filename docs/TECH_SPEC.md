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

浏览器通过 Access 进入导航与业务 API；独立身份 Worker 提供用户名密码及 OIDC。身份登录和 OIDC 端点不能放在依赖自身的 Access 策略后面。内网应用通过各自域名进入 Access 和正式 Tunnel。

身份 Worker 独占身份 D1；导航 Worker 独占业务 D1，图标正文放入 R2。业务请求先校验 Access JWT 的签名、issuer、audience 和有效期，再查询当前账号状态与角色。不能信任浏览器或未验签的邮箱头。

## 4. 数据流与状态

用户登录身份服务后，Access 完成 OIDC 授权码交换并颁发入口会话。业务 API 从可信身份映射到稳定用户 ID，过滤可见应用；写入还要求管理员角色。账号停用的即时校验不使用旧的 15 秒管理员缓存。

导航点击只发生浏览器跳转。SSE、WebSocket、上传和模型请求进入目标应用。身份会话复用不等于应用已接入身份，也不等于应用具有用户数据隔离。

## 5. 接口与存储

已有接口见上游 `docs/reference/API_CONTRACT.md`；新增目标契约见 [API.md](API.md)。模型、迁移边界见 [DATA_MODEL.md](DATA_MODEL.md)。增量迁移不覆盖原 `schema.sql`，不在应用版本回滚时自动撤销数据迁移。

## 6. 错误与观测

新接口使用明确的 HTTP 状态：401 未认证、403 无权限或停用、409 版本冲突、422 校验失败、429 限流、503 依赖不可用。私有响应设 `Cache-Control: no-store`。记录操作类型、结果与请求 ID；不记录密码、Token、Cookie 或完整授权码 URL。

## 7. 身份验证实施边界

`identity/` 是独立身份验证模块，固定 Better Auth 与官方 OAuth Provider 版本。先通过真实 HTTP handler 的登录、OIDC 和停用测试，再验证 Workers/D1 运行兼容性。该模块的本地结果不证明 Cloudflare Access 或实际 WebUI 兼容。

身份插件使用 ES256。当前官方实现由 `@better-auth/oauth-provider` 提供 OIDC；此包仍属于方案指定的 Better Auth，不另选身份框架。

## 8. 部署和技术限制

目前只建立本地二开基线。导航 Worker 仍执行上游单管理员行为，不能据此宣称团队私有版可上线。真实域名、Access、Tunnel 和身份数据库尚未配置；进入下一阶段前必须完成 AC-003、AC-009 的真实验证。

前端视觉沿用原代码，待身份阶段通过后再按 ITEI 改造。当前没有引入 React 或第二套 UI 框架。

## 9. 决策与来源

- [ADR-001](decisions/ADR-001.md)：CF-Navs 二开与技术栈例外。
- [ADR-002](decisions/ADR-002.md)：NavSphere 交互复用边界。
- [ADR-003](decisions/ADR-003.md)：统一身份及 Cloudflare 部署结构。
- [Cloudflare Generic OIDC](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/)：回调和签名算法。
- [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider)：OIDC 提供方插件。
