# 上游来源与变更边界

## 来源

| 项目 | 固定版本 | 用途 |
|---|---|---|
| [CF-Navs](https://github.com/lbjxr/CF-Navs) | `5f1b50ac89e77b13ff443eeeb4ddb1dd19b8105b` | 二次开发底座；保留完整 Git 祖先和根目录 `LICENSE` |
| [NavSphere](https://github.com/tianyaxiang/NavSphere) | `6ba74fab9f86aa6ba4e276c002128a8f5a0acc0a` | 交互和导入格式参考，目前未复制源码 |

## 本地基线

`upstream/cf-navs-5f1b50a` 本地分支固定原始快照，工作分支为 `develop`。远端 `upstream` 仅用于读取；尚未设置本项目 `origin`。初始目录内的规范和用户方案已保留。

## 更新方法

后续先检查工作区，再读取上游提交差异。身份、私有缓存、数据迁移和 ITEI 视觉属于本项目改造边界，合并必须重新验证。不得直接覆盖规范目录或用上游单管理员认证替代成员权限。

## 文档差异

上游 `README.md` 和 `CONTRIBUTING.md` 对部署分支有不一致描述；本项目当前只做本地开发，无远端部署配置。历史指南保留作为来源，ITEINav 部署必须以本项目 `TECH_SPEC.md` 和实际配置为准。
