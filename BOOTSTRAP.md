本次开发模式：`二次开发`（依据 `ITEInav实施方案.md` 已确认的 CF-Navs 二次开发方案）。

请按照上述开发模式初始化项目上下文，不要自行更改或重新判断开发模式。

开始工作前，先读取并遵守以下项目约定：

- 技术栈：`TechStack/`
- UI 与视觉规范：`itei-design-system/`
- 软件开发文档规范：`software-development-docs/`
- 用户手册规范：`manual-writing-prompt.md`

已有约定优先，不要自行引入新的技术栈、框架、视觉体系或文档体系。

然后阅读当前项目，包括 README、AGENTS.md / CLAUDE.md、目录结构、代码、配置、测试、Git 状态、近期提交以及已有 `docs/` 文档。

根据本次开发模式处理：

- **从头开始**：先建立 `PRD.md → TECH_SPEC.md → ACCEPTANCE.md`，再进入开发。
- **二次开发**：先理解现有系统，再增量更新相关 PRD、TECH_SPEC 和 ACCEPTANCE，不无理由重写已有架构。
- **重构**：保持既有功能和外部行为不变，以现有测试和 Acceptance Criteria 为基线，重点维护 TECH_SPEC；先建立必要的测试保护，再重构。
- **修复**：先复现问题并建立失败测试或验证条件，再进行最小必要修复；除非原有需求定义本身存在缺失，否则不要扩大需求范围。

开发统一按照：

```
git → plan → goal + TDD
```

执行。

Git：先确认当前状态、分支、已有修改和相关历史，不覆盖与本任务无关的修改。

Plan：完成必要的代码和文档调查后制定计划，明确修改范围、依赖、风险和验证方式。

Goal + TDD：将 Plan 转换成明确、可验证的 Goal，依据 `docs/ACCEPTANCE.md` 建立测试或验证条件，并按照：

```
失败测试/验证 → 最小实现 → 测试通过 → 重构
```

推进。

编译成功、程序能够启动或代码已经生成，都不能单独视为完成；必须验证相应 Goal 和 Acceptance Criteria。

涉及 UI 时遵循 `itei-design-system/`。

涉及 AI Agent 时遵循 `TechStack/`，默认基于 Pi Agent 开发。

功能稳定并通过验收后，如需要用户手册，再按照 `manual-writing-prompt.md` 编写。

现在先读取项目约定和当前仓库，根据我指定的开发模式整理必要上下文、维护需要更新的开发文档，并给出 Plan；随后按 Goal + TDD 开始执行。
