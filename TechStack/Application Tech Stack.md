# Application Tech Stack

原则：优先使用少量成熟技术栈覆盖绝大多数项目，避免因项目类型变化频繁更换语言和框架。

## Web App

React 19 + TypeScript 7 + Vite 8 + Tailwind CSS 4 + shadcn/ui。

## Desktop App

Electron 44 + React 19 + TypeScript 7 + Vite 8 + electron-vite + Tailwind CSS 4 + shadcn/ui，使用 electron-builder 打包和发布。

## CLI / Automation Script

Python 3.14 + uv + Typer + Pydantic + httpx + Rich。

简单的一次性脚本保持单文件；

## AI Agent

Python 3.14 + uv + Pydantic，模型调用优先使用官方 SDK；需要复杂 Agent runtime 时再引入 Agents SDK。

工具接口优先设计为普通 Python function，存在跨 Agent、跨应用复用需求时再暴露为 MCP。

## Browser Extension

WXT + React 19 + TypeScript 7 + Vite + Tailwind CSS 4 + shadcn/ui，采用 Manifest V3。

优先支持 Chromium 系浏览器；存在明确需求时再处理 Firefox、Safari 兼容。

## Windows / Industrial Application

一般桌面应用仍优先 Electron。

只有涉及串口、驱动、COM/OLE、Windows 专有接口、工业设备 SDK、长期运行工位软件或旧系统兼容时，采用：

C# + .NET 10 + WPF + CommunityToolkit.Mvvm。

工业协议或厂商 SDK 根据设备实际情况增加，不预先引入。

## Shared Rules

用户界面类项目尽量统一 React + TypeScript。

研究、数据处理、爬虫、自动化和 Agent 后端尽量统一 Python。

跨 Agent 或跨应用能力优先通过 MCP 暴露。

数据库、ORM、状态管理、缓存、消息队列和云服务均属于项目级选择，不写入基础技术栈。
