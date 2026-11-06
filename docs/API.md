# ITEINav 接口契约

## 1. 范围与状态

团队 API 由 `worker/team/index.ts` 装配，使用 `wrangler.team.jsonc`，前端位于 `src/team/`。上游入口暂留作基线回归，未接入团队路由。身份端点见 [身份服务](../identity/README.md)，联调样例的简化响应见 [样例说明](../integration/README.md)。当前生产使用自身会话模式。

## 2. 认证和响应

每个响应带服务端生成的 `X-Request-ID`，可与运行日志对应；成功目录写入还与审计记录 ID 对应。客户端提交的同名头不参与编号。

业务 API 使用已验签的 `Cf-Access-Jwt-Assertion`，并检查身份服务中的当前账号状态。禁止信任 `Cf-Access-Authenticated-User-Email` 等单独的浏览器可构造头。管理员写操作额外检查服务端角色。

上述 JWT 规则适用于 `AUTH_MODE=access`。当前优先部署的 `session` 模式通过身份 RPC 验证同域 Better Auth Cookie 和数据库会话，再检查当前账号状态；Access JWT 不能代替 Cookie。登录和身份管理 HTTP 由导航转发到私有身份 Worker。匿名访问 `/` 跳转 `/sign-in`，匿名 API 仍返回 401。

成功响应沿用 `{ code: 0, msg: '', data }`；错误同时使用正确 HTTP 状态和稳定错误码。身份模块遵循 Better Auth 的协议响应，不强行包装 OIDC 响应。私有响应均为 `no-store`。

## 3. 团队业务接口

| 方法与路径 | 输入/输出 | 权限与副作用 |
|---|---|---|
| `GET /api/me` | 稳定用户 ID、用户名、角色、`identity_url` | 有效用户，只读 |
| `GET /api/apps` | 分类、可见应用、已启用 `radar_issues`、数据版本；不含源站 | 有效用户，只读 |
| `GET /api/admin/catalog` | 分类、全部应用及管理字段、全部 `radar_issues`、全局版本 | 管理员，只读 |
| `POST /api/admin/apps` | 应用字段、分类和范围；返回新版本 | 管理员，新增 |
| `PUT /api/admin/apps/:id` | 内容及预期版本 | 管理员，过期版本返回 409 |
| `DELETE /api/admin/apps/:id` | 预期版本 | 管理员，删除 |
| `POST /api/admin/categories` | 分类字段及预期版本 | 管理员，新增 |
| `PUT /api/admin/categories/:id` | 分类字段及预期版本 | 管理员，编辑 |
| `DELETE /api/admin/categories/:id` | 预期版本 | 管理员，仅能删除空分类 |
| `POST /api/admin/radar-issues` | `{expected_version, issue: {year, week, url, enabled}}` | 管理员，新增；年份周次唯一 |
| `PUT /api/admin/radar-issues/:id` | 同新增结构，完整替换可编辑字段 | 管理员，过期版本返回 409 |
| `DELETE /api/admin/radar-issues/:id` | `{expected_version}` | 管理员，删除 |
| `POST /api/admin/reorder` | 完整排序集合、分类归属、预期版本 | 管理员，原子更新 |
| `POST /api/admin/import/preview` | JSON、格式标识 | 管理员，校验和预览，无写入 |
| `POST /api/admin/import` | 已校验数据和预期版本 | 管理员，事务写入；无效数据 422 |
| `GET /api/admin/export` | 可恢复的版本化 JSON | 管理员，只读 |
| `GET /api/admin/members` | ID、用户名和启用状态；最多 1000 人 | 管理员；身份 RPC 再核验当前管理员 |
| `POST /api/admin/icons` | 原始图片正文，返回 `{url}` | 管理员；按配置存入 R2 或 D1，不修改目录版本 |
| `POST /api/admin/icons/fetch` | `{url}`，返回受控图标地址 | 管理员；仅抓取配置允许的可信域名 |
| `GET /api/icons/:uuid` | 图片正文 | 管理员或可见应用引用该图标的成员；`no-store` |

写操作请求的版本字段为 `expected_version`。应用内容放入 `app`，分类内容放入 `category`；PUT 为完整替换该记录的可编辑字段。新增响应为 `{ version, id }`，其他修改返回 `{ version }`。重排提交完整 `apps: [{id, category_id}]`、`categories: [{id, parent_id}]`，数组顺序即新顺序；缺失、重复或未知 ID 拒绝。

导入预览提交 `{ document }`，返回标准化的 `document` 和 `warnings`；导入提交 `{ expected_version, document }`，服务端重新校验。ITEINav 文档是 `{format: 'iteinav', schema_version: 2, categories, apps, radar_issues, version}`。NavSphere 文档用 `{format: 'navsphere', schema_version: 1, data: 原始导航JSON}` 包装。版本 2 导入同时替换周刊；版本 1 和 NavSphere 保留当前周刊，预览警告明确说明。标准化旧文档仍带 `schema_version: 1`，其空 `radar_issues` 不参与替换。预览不改变数据版本。

账号管理由身份 Worker 提供，导航不复制身份表。`GET /api/apps?q=` 在用户可见应用中匹配名称、描述和标签，同时在启用周刊中匹配刊名、年份和周次。周刊按年份、周次倒序。

## 4. 协议限制

导入格式必须带版本，未知版本拒绝。JSON 请求上限 2 MiB；最多 200 个分类、1000 个应用，分类最多两层；最多 2000 期周刊，年份为 1000–9999，周次为 1–53，人工填写。周刊地址遵守应用入口的 HTTPS 域名规则。名称上限为分类 80 字符、应用 120 字符；描述 2000 字符；每应用最多 20 个标签，每标签 40 字符；指定成员最多 100 人。

业务写请求必须为同源 JSON，每管理员每分钟最多 30 次（包含预览和失败请求）。超限返回 429 和 `Retry-After: 60`。错误码包括 `unauthorized`、`forbidden`、`version_conflict`、`invalid_input`、`rate_limited`、`identity_unavailable`。不能以客户端隐藏按钮代替授权。

图标上传使用图片 MIME 和原始二进制正文，上限 256 KiB。只接受签名与 MIME 一致的 PNG、JPEG、WebP、ICO；拒绝 SVG。上传与抓取共用独立的每管理员每分钟 10 次限额。抓取还计入业务写入限额，完整操作最多 5 秒，禁止任何重定向、明文 HTTP、端口及 URL 凭据。`ICON_FETCH_HOSTS` 是维护者设置的精确域名列表，默认空；只应添加 DNS 由可信方控制的公网图标域名，不支持任意地址代理。

新建应用未指定图标且入口域名已获准时，服务端尝试抓取该域名的 `/favicon.ico`。沿用图标限流与验证，抓取失败不阻止创建；已有图标和后续编辑不会被自动覆盖。

## 5. 兼容性

团队入口不挂载旧单管理员登录、安装器、恢复入口和公开读取。已覆盖这些旧路径在有效身份下返回 404，匿名请求返回 401。原上游入口和对应测试仅供基线追溯，不能用于团队部署。

`/` 与 `/assets/` 也先验签、检查当前账号，再读取静态资源。`GET /logout` 跳转身份服务的退出页面；页面撤销身份会话后，前往 `NAV_URL` 的 Access 退出地址。其他应用会话的撤销仍需真实验证。

在 `session` 模式下，私有静态资源先校验 Cookie 会话；退出后返回同域登录页，不调用 Access。公开身份页面只提供表单，成员数据和写操作仍要求管理员会话。
