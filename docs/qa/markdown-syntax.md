# Markdown 语法验收 · 2026-12-01

被测应用：本机 Studio，部署版本 `ecf5709e`。对象为 `.md` 源码预览、保存与协作，以及 DOCX 的输入快捷语法。

| 对照集 | 已执行 | 浏览器预览与规范期望 DOM 一致 | 差异 |
| --- | ---: | ---: | ---: |
| CommonMark 0.31.2（26 类） | 652 | 572 | 80 |
| cmark-gfm 的 GFM 0.29（31 类） | 672 | 582 | 90 |

两个规范有重合：1,324 条期望值，693 份不同的输入。每份输入均经过部署中的源码编辑器和预览；比较时仅归一化 HTML 序列化差异（如属性顺序）和末尾空白。浏览器运行中没有捕获到页面异常。另在纯 CommonMark 参考配置下，仅在 Node 中对比字符串，652/652 与官方输出一致。此结果不替代上表的产品结果。

### 差异明细

| 产品行为 | CommonMark | GFM |
| --- | ---: | ---: |
| 原始 HTML 标签、注释按文本显示 | 72 | 72 |
| 非允许协议的链接不保留目标地址 | 4 | 4 |
| 额外识别裸网址、邮箱等 | 4 | 4 |
| 保留嵌套强调节点，旧规范样例的 HTML 将其合并 | 0 | 9 |
| `ftp://` 裸地址按文本显示（GFM #628） | 0 | 1 |

链接、图片、转义、字符实体、引用定义、标题、分隔线、段落、软硬换行、缩进和围栏代码、行内代码、引用块、嵌套列表、强调等均在官方套件内。GFM 扩展章节：表格 8/8、任务列表 2/2、删除线 2/2、扩展自动链接 10/11 一致；原始 HTML 过滤的 1 例采用上表的文本显示规则。

### 专项结果

- 1360px、480px 均用包含中文、emoji 和脚注的混合文档核对了脚注链接、已完成/未完成复选框、表格对齐、删除线与行内代码的区别。数学公式按文本显示；`mermaid` 围栏按代码块显示，不生成图。
- `.md`：从工作台新建，两个独立浏览器会话在同一版本上同时修改。两端均收到双方的修改；刷新后仍能读到，下载的 `.md` 保留原始语法。此项不覆盖跨设备网络或账号权限。
- DOCX：实际键入一到六级标题、粗体、斜体及删除线，继续输入并下载。解包验证标题样式和文字属性；连续七个 `#` 保留为原文。普通文字文档的快捷语法与 `.md` 全文解析是两个不同的功能。

[逐例索引](markdown-syntax.csv)记录套件、编号、章节、结果、差异原因。原始输入与规范期待值以如下固定版本为准，运行时的实际 HTML 保存在本机 `.artifacts/md-work/syntax-results.json`。

### 复验

在仓库根目录，启动本机服务并使 Node 可解析 `playwright`，安装 `studio` 锁文件中的依赖，然后运行：

```sh
mkdir -p .artifacts/md-work
curl -fsSL https://spec.commonmark.org/0.31.2/spec.json \
  -o .artifacts/md-work/commonmark-0.31.2.json
curl -fsSL https://raw.githubusercontent.com/github/cmark-gfm/0.29.0.gfm.13/test/spec.txt \
  -o .artifacts/md-work/gfm-spec.txt
node scripts/check-markdown-syntax.cjs .artifacts/md-work/commonmark-0.31.2.json \
  .artifacts/md-work/gfm-spec.txt .artifacts/md-work
node scripts/check-markdown.cjs .artifacts/md-work
```

脚本校验两份规范文件的 SHA-256；原始规范与样例由 CommonMark 和 GitHub/cmark-gfm 作者按 CC BY-SA 4.0 发布。
