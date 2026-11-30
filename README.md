# MagicDoc · 云页文档

基于独立 Euro‑Office 的中文文档工作台，提供文字编辑器的单行工具栏和电子表格的双行工具栏。编辑、公式计算和 Office 文件导出由 Euro‑Office 引擎完成。

## 本机运行

需要 Node.js 22.12+、npm、`zip` 和 Docker Compose。

```sh
git clone git@github.com:chaitin/MagicDoc.git
cd MagicDoc
(cd studio && npm ci && sh build.sh)
docker compose up -d --wait
```

打开 [工作台](http://localhost:8084/studio/)；[原版编辑器入口](http://localhost:8084/example/)可用于对照。使用 `docker compose stop` 停止服务并保留数据。

当前部署仅监听本机。编辑页的分享按钮复制本机链接，尚未实现跨设备邀请或分享权限管理。

前端结构、模板与数据存储说明见 [studio/README.md](studio/README.md)。工作台采用 [AGPL-3.0-only](studio/public/LICENSE.txt)；引擎及附带素材的署名和许可见 [NOTICE](studio/public/NOTICE)。
