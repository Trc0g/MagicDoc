# 即应文档 · MagicDoc

基于独立 Euro‑Office 的中文文档工作台，提供文字编辑器的单行工具栏和电子表格的双行工具栏。编辑、公式计算和 Office 文件导出由 Euro‑Office 引擎完成。

## 本机运行

需要 Git、Node.js 24、npm、`zip` 和 Docker Compose。`editor/web-apps/` 是完整上游源码快照和本地修改，直接随本仓库检出，无需 fork 或初始化子模块。

```sh
git clone git@github.com:chaitin/MagicDoc.git
cd MagicDoc
sh scripts/build-image.sh
docker compose up -d --wait
```

打开 [工作台](http://localhost:8084/studio/) 或[单独编辑器入口](http://localhost:8084/example/)。两个入口都运行同一套编译后的编辑器。使用 `docker compose stop` 停止服务并保留数据。源码修改请先提交：发布脚本仅构建指定的 Git HEAD，不打包未提交文件。升级与回退见 [编辑器维护说明](editor/README.md)。

当前部署仅监听本机。编辑页的分享按钮复制本机链接，尚未实现跨设备邀请或分享权限管理。

前端结构、模板与数据存储说明见 [studio/README.md](studio/README.md)。工作台采用 [AGPL-3.0-only](studio/public/LICENSE.txt)；引擎及附带素材的署名和许可见 [NOTICE](studio/public/NOTICE)。
