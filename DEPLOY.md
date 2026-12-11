# 部署说明

## 方式一：Railway（推荐）

1. 把项目推到 GitHub。
2. Railway 新建 Project → Deploy from GitHub repo。
3. 在服务设置里添加 Volume：
   - Mount path：`/data`
4. 添加环境变量：

```text
HOST=0.0.0.0
DATA_DIR=/data
UPLOAD_DIR=/data/uploads
```

5. 部署完成后打开：

```text
https://你的项目.up.railway.app/api/health
```

应返回：

```json
{"ok":true,"service":"mianjian-api","ai":"mock"}
```

6. 打开管理后台：

```text
https://你的项目.up.railway.app/admin/home
```

登录 `superadmin / Super@123`，到系统设置填百炼 Key。保存后健康检查里的 `ai` 会变成 `openai`。

## 方式二：Render

项目根目录已带 `render.yaml`。在 Render 里 New → Blueprint，选择仓库即可。

注意：

- 需要 Starter 及以上套餐才能挂持久化磁盘
- 免费实例会休眠，评审期间不稳定

## 环境变量

```text
HOST=0.0.0.0
PORT=4000          # 平台通常会自动注入
DATA_DIR=/data
UPLOAD_DIR=/data/uploads
```

`PORT` 由平台注入时不要写死。

## APK 重新构建

公网地址确定后：

```powershell
cd D:\lab-projects\web\two\client
$env:VITE_API_BASE_URL="https://你的公网域名"
npm run build
npx cap sync android
cd android
$env:JAVA_HOME="D:\develop\android-studio\jbr"
.\gradlew.bat assembleRelease
```

如果只是继续本地调试：

```powershell
$env:VITE_API_BASE_URL="http://10.0.2.2:4000"
```

## 提交前检查

- 不要把 `.env`、`server/data`、`server/uploads`、`work/` 提交
- 不要把百炼 Key 写进前端
- 线上管理员密码必须改掉
- 演示账号使用中性用户名
