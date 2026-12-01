# 即应文档工作台

工作台负责文件入口、新建模板、星标及导航；编辑器通过 iframe 打开。工作台不访问编辑器内部 DOM，不渲染格式工具栏。桌面编辑器代码位于 `../editor/web-apps`。生产账号、文件 ACL 与邀请服务尚未接入；当前使用 Euro-Office 示例宿主，只供本机体验。

发布及启动请见[仓库根 README](../README.md)。仅构建工作台时，在 `studio/` 下运行 `npm ci && sh build.sh`；此操作不会更新运行中的派生镜像。若需重新生成模板，运行 `python3 templates.py`（依赖 `openpyxl` 和 `python-pptx`）。文档存储在 Compose 的 `examples` 卷；星标、最近打开与回收站为浏览器本地状态。
