# 面见 AI · 模拟面试与简历优化平台

前后端分离项目。

## 环境

- Node.js 24+
- Windows / macOS / Linux

## 启动

```bash
npm install
npm run install:all
npm run dev
```

或双击 `启动.bat`。

- 前端：http://127.0.0.1:5173
- 后端：http://127.0.0.1:4000
- 数据库：`server/data/mianjian.sqlite`，首次启动自动创建
- 上传文件：`server/uploads/`

生产构建：

```bash
npm run build
npm start
```

访问 http://127.0.0.1:4000。

## 演示账号

| 角色 | 账号 | 密码 |
| --- | --- | --- |
| 学生 | `student1` | `Student@123` |
| 学生 | `student2` | `Student@123` |
| 运营管理员 | `operator` | `Operator@123` |
| 超级管理员 | `superadmin` | `Super@123` |

## 目录

```text
client/                 React + TypeScript + Vite
  src/api.ts            API、上传进度、SSE 流解析
  src/auth.tsx          登录状态与角色
  src/Shell.tsx         学生/后台布局
  src/pages/            登录、工作台、简历、面试、报告、后台
server/                 Express + SQLite
  src/db.ts             建表、种子账号、会话、日志
  src/auth.ts           Bearer token 与角色校验
  src/ai.ts             AI 诊断/面试/报告，mock 与 OpenAI 兼容流式
  src/pdf.ts            中文 PDF 报告导出
  src/index.ts          API 路由与静态托管
启动.bat                一键启动前后端
```

## 主要接口

```text
POST /api/auth/register
POST /api/auth/login
GET  /api/auth/me
GET  /api/resumes
POST /api/resumes/upload
POST /api/resumes/manual
PATCH /api/resumes/:id
POST /api/resumes/:id/diagnose
GET  /api/resumes/:id/diagnosis.pdf
POST /api/interviews
GET  /api/interviews
GET  /api/interviews/:id
POST /api/interviews/:id/opening
POST /api/interviews/:id/messages
POST /api/interviews/:id/retry
POST /api/interviews/:id/end
GET  /api/interviews/:id/report.pdf
GET  /api/admin/stats
GET  /api/admin/users
PATCH /api/admin/users/:id/status
GET  /api/admin/logs
GET/POST/PATCH/DELETE /api/admin/sensitive-words
GET/PUT /api/admin/settings
```

## AI 配置

默认使用本地模拟 AI，无需密钥即可演示。

超级管理员在「系统设置」中可切换为 OpenAI 兼容接口：

- Base URL，例如 `https://api.openai.com/v1`
- API Key
- 模型名
- 超时时间
- 模拟故障率（0–1，用于测试降级）

接口失败时会保留当前会话，学生可以重试；后台记录 `ai_error` 日志，不记录聊天正文。

## 数据与权限

- 密码使用 scrypt 加盐哈希。
- 学生只能读取和操作 `user_id` 等于自己的简历、面试和报告。
- 运营管理员只能查看账号、统计、日志、敏感词，不能读取简历文本或聊天内容。
- 超级管理员额外可修改系统参数和 AI 密钥。
- PDF 文件不通过静态目录暴露；删除简历时同步删除物理文件。
