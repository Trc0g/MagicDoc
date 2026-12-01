# MagicDoc 仓库协作约定

本文件适用于整个仓库。目录结构和本机启动见 [README.md](README.md)；这里记录修改代码时要守住的边界，以及过去实际发生过的回归。

## 改在哪一层

- 保留 `studio/` 和 `editor/`。文件列表、新建入口、标题栏、分享和宿主错误页归 `studio/`；工具栏、选区、公式栏和画布归 `editor/web-apps/`。不要从外层 React 页面查询或搬动 iframe 里的控件。跨层命令参考 `studio/src/editor.jsx`：校验消息来源，由编辑器在执行时检查权限。
- 编辑器定制直接改仓库里的上游源码并编译。保持独立 DocumentServer 部署，不引入 Nextcloud、独立 fork 或子模块。不要把改运行中容器、`studio/dist/` 或 `.artifacts/` 当作源码修复。
- 上游版本以 [`editor/upstream.env`](editor/upstream.env) 为准。升级时核对 DocumentServer、SDK 和 `web-apps` 的对应关系；替换用户可见的欢迎页、加载页和错误页时，保留“关于与源码”、许可证及必要署名。

## 不让原版工具栏回来

- `setTab` 和 `activateNativeRibbonTab` 已删除，不得重新定义、加兼容别名或绕过检查。工具栏导航统一经过 `Common.UI.Mixtbar.requestToolbarTab`。文字和表格保持自定义主工具栏；其他命令打开对应面板，不重新激活整页原生标签。
- 接入新命令前，查**手动和自动入口**：工具栏按钮、文件菜单、快捷键、`tab:set-active` 通知，以及页眉页脚、表格设计、透视表等选区回调。只改按钮或只隐藏 CSS，挡不住 SDK 自动切页。
- 复用原有编辑命令、选区、禁用状态和协同逻辑。只读、受限、PDF、演示、Visio 也走定制界面，参考 [`MagicDocReaderRail.js`](editor/web-apps/apps/common/main/lib/component/MagicDocReaderRail.js)。权限不允许或尚未实现的操作不要做成可点击的空按钮。

## 界面约定与常见回归

| 修改对象 | 约定与验收重点 |
| --- | --- |
| 标题与导航 | 工作台主标题、文字文档文件名居中；工作簿和演示文稿名称在左上。星标、同步状态和分享按钮不能把居中标题挤偏。新建菜单保留文档、表格、幻灯片；不要恢复“新建 PDF”。 |
| 命令与布局 | 文字的工具和常用下载格式放在标题栏 `⋮`；单行、双行、隐藏收在“工具栏布局”。改隐藏模式时要实测：隐藏 → 刷新 → 从标题菜单恢复。 |
| 弹层 | 菜单项的图标、文字、箭头各自对齐。字体、字号等下拉框不能被可滚动的工具栏裁掉。PPT 主题、切换、动画的宽预览用选择器展开，不把整条横向预览塞进窄弹层。实际点击选项并检查结果，不只检查“面板可见”。 |
| 加载与错误 | 同时检查入口 HTML 的加载层和 SDK 创建的第二阶段占位。慢加载、首次打开和刷新都不能闪回原版页面；真实错误、密码和权限对话框必须可操作。编辑器启动前的故障查 `studio/nginx.conf`，不要只改 React 错误提示。 |
| 画布与模板 | 空段落提示跟随真实光标、字号和缩放，输入后消失。工作表的**查看缩放**和 XLSX 的**实际行高列宽**分开处理：改新建默认尺寸要更新 `studio/templates.py` 和对应模板，在 100% 下核验，不批量改写已有文件。 |

## 如何证明改对了

按改动范围选择检查，不要求纯文档改动重建镜像。

1. **工具栏路由**：在仓库根目录运行 `python3 scripts/check-toolbar-dependencies.py`。它查已退役 API 的源码引用，不能代替浏览器验证。
2. **运行中的桌面编辑器**：使用可编辑的测试文件；本机需有 Chrome，Node 能解析 `playwright`。传入已部署工作台的**文件 URL**，不要填本地文件路径：

   ```sh
   node scripts/check-desktop-rails.cjs "$DOCX_URL" "$XLSX_URL"
   node scripts/check-slide-menus.cjs "$PPTX_URL"
   ```

   前者检查实际命令和已注册标签，后者在 1280px 和 480px 下检查七组演示菜单。改到只读、受限、PDF 或 Visio 时，另用对应文件和权限打开验证，不把 DOCX/XLSX 的通过结果当作全覆盖。
3. **修改编辑行为**：用测试副本验证“操作 → 继续输入 → 保存或导出 → 重新打开”。涉及格式时检查输出文件本身，例如 DOCX 的行列数、表头底色，或 XLSX 的公式、字号和数值格式。截图和 `/healthcheck` 均不能证明文件已正确写入。

## 构建与交付

- [`scripts/build-image.sh`](scripts/build-image.sh) **只读取已提交的 `HEAD`**。需要验证派生镜像时，先确认提交只含本次改动，再运行 `sh scripts/build-image.sh` 和 `docker compose up -d --wait`，最后打开工作台实测。仅构建工作台不会更新运行中的镜像。
- 用户说“提交”指 **commit 并 push**。先检查 `git status -sb`，不夹带无关修改、测试导出文件或本地截图；推送后核对当前分支与远端状态。交付时区分“已改源码”“已部署”“已验证”和“已推送”。
