# 上游维护与发布

`web-apps/` 是普通 Git 文件，不是 submodule。首次导入的目录树哈希为 `e87cd5ac11678f626d8a78c9de67ebece801796e`，与 `upstream.env` 指定的上游提交完全相同。首次导入提交仅含原始源码，定制另作提交，便于三方合并。

桌面文字和表格由各自的 `main/app/template/MagicDocHome.template` 声明控件插槽，Toolbar view/controller 在插槽渲染并绑定编辑命令。演示编辑区见 `web-apps/apps/presentationeditor/main/app/view/MagicDocSlideDesk.js`；演示、PDF、Visio 及只读和受限模式的共用工具栏见 `web-apps/apps/common/main/lib/component/MagicDocReaderRail.js`。移动端仍使用配套基础镜像的前端。

1. 选新 DocumentServer 镜像，核实版本、build 号与发布 tag，用 `git ls-tree <DocumentServer提交> web-apps` 取得配套前端提交。
2. 在维护分支临时获取上游 `web-apps` 的新旧提交。在上游检出目录执行 `git diff --binary --full-index OLD NEW`，回到产品仓用 `git apply --3way --index --directory=editor/web-apps` 应用补丁（需先 fetch 上游对象以支持三方合并）。解决模板冲突，提交上游更新，并同步 `upstream.env`。
3. 在仓库根目录运行 `sh scripts/build-image.sh`，使用当前已提交版本和上游 lockfile 编译五种桌面前端，复用官方镜像的 SDK、字体、移动端和服务端。镜像含工作台、Nginx 配置及与构建对应的可下载源码；无需挂载宿主构建产物。
4. 在独立数据卷验证直接打开文档和工作簿、跨会话编辑、保存回写、重新打开以及下载 Office 文件。发布时固定 `MAGICDOC_IMAGE=magicdoc/editor:<完整产品提交>`，回退时改回上一镜像标签并重新创建服务。若上游有数据迁移，先按上游要求备份并验证恢复。
