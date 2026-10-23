# 团队版本地验证

## 当前入口

团队 Worker 使用 `worker/team/index.ts` 和 `wrangler.team.jsonc`。它复用上游数据表，通过 `migrations/0001_team.sql` 增量扩展。旧入口保留作上游回归参考，不能用旧入口部署团队版。

## 验证命令

根目录与 `identity/` 分别运行 `npm ci`，然后在根目录执行：

```powershell
npm test -- tests/unit/teamApi.test.ts
npm run type-check
npm run smoke:team
npm run preview:team
```

smoke 自动建立一次性业务 D1、身份 D1、R2 和两个 Worker，使用真实身份 RPC；退出时释放环境。外部 Access JWT 使用本地签名及 JWKS，不访问或修改 Cloudflare 账号。`build:team-worker` 只打包预演。

预览地址为 `http://localhost:8790/__local`，可以切换管理员、成员和匿名夹具。普通页面仍走正式验签与权限逻辑，测试签名只由本地运行器注入。预览含 6 个示例应用，地址为占位域名；它们不是已部署的真实应用。

身份登录页为 `http://localhost:8789/sign-in`，管理员用户名与随机密码保存在忽略的 `integration/preview.local.json`。登录后可以进入成员管理。按 Ctrl+C 停止预览；目录、账号与图标均为本轮临时数据。两种角色都不连接 Cloudflare 账号。

管理工作台支持分类和应用维护。指定成员从身份服务加载；拖拽或方向按钮调整顺序，编辑所属分类也可以移动应用。并发冲突保留草稿，但暂停再次保存；“重新载入数据”会放弃草稿。导入先显示数量与警告，再由管理员确认替换。

图标可上传 PNG、JPEG、WebP、ICO，最大 256 KiB。抓取需要维护者先在 `ICON_FETCH_HOSTS` 中填写可信公网域名，默认关闭；缺图或加载失败使用本地 Tabler 图标。

## 迁移边界

空业务库先应用上游 `schema.sql`，再应用团队迁移；已有上游库先备份，再只执行增量迁移。旧应用保留 ID 和地址，但默认为停用且仅管理员可见。启用前补齐受控入口、网络类型和访问范围。

全局版本保护所有写入。导入预览不写入，确认导入为完整替换；操作前下载管理员导出。JSON 中包含源站配置，只供管理员保管。R2 图标对象需要另行备份，不能只保存 JSON 引用。

## 待补齐的部署条件

真实 Access、身份域名、应用域名、Tunnel 和运营商网络验收尚未执行。默认团队配置缺少 Access 参数，会返回 503。实际账号、数据库 ID、域名和密钥仅放在 Git 忽略的本地配置或 Cloudflare secret 中。
