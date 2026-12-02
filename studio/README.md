# 即应文档工作台

工作台负责文件入口、新建模板、星标及导航；Office 文件通过 iframe 打开。工作台不访问编辑器内部 DOM，不渲染格式工具栏。桌面编辑器代码位于 `../editor/web-apps`。生产账号、文件 ACL 与邀请服务尚未接入；当前使用 Euro-Office 示例宿主，只供本机体验。

发布及启动请见[仓库根 README](../README.md)。仅构建工作台时，在 `studio/` 下运行 `npm ci && sh build.sh`；此操作不会更新运行中的派生镜像。若需重新生成模板，运行 `python3 templates.py`（依赖 `openpyxl` 和 `python-pptx`）。文档存储在 Compose 的 `examples` 卷；星标、最近打开与回收站为浏览器本地状态。

「新建 → Markdown」或上传 `.md` 会打开源码编辑器，可切换分栏和预览、复制本机协作链接、下载原文。它以 SQLite 存储正文和有序编辑记录（Compose 的 `state` 卷，`markdown/workspace.sqlite3`），客户端按版本确认修改并在并发时重排本地编辑。显示「已同步」后即可关闭；断线时保留当前页面或先下载副本。旧 Office 示例列表中的 `.md` 可通过上传创建可编辑副本。

「新建 → 文档」创建连续画布的原生在线文档，标题和富文本正文按独立 ID 保存到工作区 SQLite。通过「新建 → 导入 Word」或文档菜单导入 .docx 为新的在线文档，通过「导出 Word」下载 .docx。转换覆盖常见正文格式、列表、表格和嵌入图片；分页、页眉页脚、图表、公式、修订与批注等 Word 专用结构可能简化或省略。普通上传可保留原文件并在 Office 编辑器中打开。

Office 文字文档可直接输入常用 Markdown 快捷语法：在空段落键入 `#` 至 `######` 再按空格设为对应标题；在段末输入 `**粗体**`、`*斜体*` 或 `~~删除线~~` 再按空格应用格式。DOCX 保存的是文字格式，源码编辑器则保留 Markdown 标记。端到端验证：在仓库根目录运行 `node scripts/check-markdown.cjs`（需要本机部署、Chrome、Playwright）。

Markdown 和 Office 共用文件标题栏。打开同一 Markdown 链接时，源码和分栏视图会显示其他编辑者的昵称、光标及选区。右侧「文档与显示设置 → 协作昵称」可更名；未设置时显示访客编号。昵称保存在当前浏览器，不代表账号身份。光标是短时在线状态，不写入文档或版本历史；关闭页面或断线后约十秒移除。双客户端验证见 `scripts/check-markdown-presence.cjs`。
