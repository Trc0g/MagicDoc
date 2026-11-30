# 云页文档

Euro‑Office 9.3.8.37 的本机工作台与紧凑文字工具栏，采用 AGPL-3.0-only。
本地入口 `/studio/`，原版 `/example/`。应用使用实际 Euro-Office example 存储、上传与签名配置，不在浏览器重新签发编辑令牌。

在此目录运行 `npm ci && sh build.sh`，然后在上一级运行 `docker compose up -d --wait`。
空白 Office 模板来自当前引擎；`public/templates/` 包含已生成的模板，运行构建无需 Python。若需再生成项目和会议模板，运行 `python3 templates.py`（依赖 openpyxl）。

`src/editor-bridge.js` 为固定版本的同源 UI 适配层，并非跨域 SDK。桌面文字和 XLSX 表格均有定制布局。`src/sheet-skin.js` 重排真实的工作簿命令、保留公式栏及选区，并且仅在界面层调整网格配色。演示、PDF、原生移动编辑器使用原生控件。支持从菜单切换完整工具栏。
工作区文件实际存放在 Compose 的 `examples` 卷；星标、最近打开和回收站筛选是当前浏览器的本地状态。示例文件服务不是多租户业务后端。
