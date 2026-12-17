# 测试说明

测试只面向本地临时环境，**不要指向生产地址**，也不需要任何真实 API Key。

## 测试账号

测试启动的是全新临时数据库，服务会自动初始化演示账号：

| 角色 | 账号 | 密码 |
| --- | --- | --- |
| 学生 | `student1` | `Student@123` |
| 学生 | `student2` | `Student@123` |
| 运营管理员 | `operator` | `Operator@123` |
| 超级管理员 | `superadmin` | `Super@123` |

这些是仓库内公开的演示账号，不包含任何线上密钥或真实用户数据。

## 安全设计

- 每次运行都会在随机本地端口启动独立服务，使用操作系统临时目录作为 `DATA_DIR` / `UPLOAD_DIR`；
- 不会读写 `server/data`、`server/uploads`，也不会请求 Railway 生产环境；
- 临时数据库 AI 配置为默认的模拟 AI（mock），不调用真实大模型；
- 生成的简历 PDF、截图、下载文件都在被 `.gitignore` 忽略的 `e2e/test-results/` 或系统临时目录中；
- 测试结束后自动关闭服务并删除临时数据库。

## 运行

首次需要安装依赖：

```bash
npm install
npm run install:all
```

接口冒烟（零新依赖，约 10 秒，32+ 项检查）：

```bash
npm run test:api
```

浏览器端到端（自动构建前端、启动临时服务、运行 Playwright）：

```bash
npm run test:e2e
```

全部跑一遍：

```bash
npm run test:all
```

Windows 默认使用本机 Edge，无需下载浏览器。其他系统先执行 `npx playwright install chromium`，或设置 `PW_CHANNEL` 指定已安装的浏览器通道。

单独生成一份测试用中文简历 PDF：

```bash
npm run make:test-pdf -- ./resume-cn.pdf
```

## 覆盖范围

- 接口：登录/注册/角色权限、简历手动录入与 PDF 上传解析、伪造 PDF 拒绝、诊断与 PDF、面试创建、SSE 开场/回答/结束、报告与 PDF、历史与越权隔离、后台设置与日志、敏感词增删、禁用账号后旧 token 失效；
- 浏览器：学生端完整流程（上传→诊断→导出→面试→报告→导出→历史）、运营后台、超管设置（密钥脱敏）、权限跳转、注册；
- 产物（截图/下载的 PDF）输出到 `e2e/test-results/`，不进入 git。

## 注意

- 接口测试和 E2E 都会启动自己的临时服务，不需要提前运行 `npm run dev`；
- 不要在测试脚本里写入真实 API Key、生产账号或生产数据库路径；
- 新增测试时保持“临时端口 + 临时数据目录 + mock AI”的隔离方式。
