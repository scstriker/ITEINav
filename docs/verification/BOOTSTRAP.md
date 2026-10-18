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

首次 `wrangler whoami` 返回登录令牌过期且不能刷新。用户已在本机完成重新登录，后续账号查询遇到 API 超时，继续核实。已获准创建普通 Web 与支持 SSE/WebSocket 的 Agent WebUI 联调样例。尚未创建或修改远端资源，域名与正式 Tunnel 待检查。样例不替代后续真实应用和运营商网络验收。
