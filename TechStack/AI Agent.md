## AI Agent

所有 AI Agent 默认基于 Pi Agent 开发。

采用 TypeScript + Node.js + Pi Agent，使用 Pi 的统一模型接口、Agent Loop、Tool Calling 和状态管理能力构建 Agent。

默认直接使用 Pi 提供的 Agent runtime，不额外引入 LangChain、LangGraph、CrewAI、AutoGen 等 Agent Framework。

Agent 的业务能力优先实现为普通 TypeScript Tool；只有存在跨 Agent、跨应用或跨语言复用需求时，才进一步封装为 MCP Server。

需要文件操作、Shell、代码编辑等 Coding Agent 能力时，优先复用 Pi Coding Agent 已有能力，而不是重新实现一套 Coding Agent Runtime。
