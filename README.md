# 即应文档 · MagicDoc

即应文档是基于 Euro-Office 的中文协作文档应用。用户可以在工作台新建文字文档、电子表格和演示文稿，或上传已有文件。桌面端为文字、表格、演示、PDF 和 Visio 提供定制界面；排版、公式计算、协同编辑和文件转换由 DocumentServer 提供。

## 项目结构

仓库分为两层：**`studio/` 管文件和导航，`editor/` 管打开文件后的编辑体验。** 例如，调整标题栏的「分享」按钮改 `studio/src/editor.jsx`；调整「插入表格」的交互则改文字编辑器源码。

```text
studio/                        工作台（React）
├── src/                       文件列表、新建入口、标题栏和编辑器容器
├── public/templates/          新建文件时使用的 Office 模板
├── templates.py               生成文字、表格和演示模板
└── nginx.conf                 工作台路由、示例宿主代理和错误页
editor/                        编辑器源码与镜像
├── web-apps/apps/             各编辑器前端及共享组件
├── web-apps/build/            桌面前端的 Webpack 构建配置
├── upstream.env               锁定上游提交、版本和基础镜像
├── build-editor-entry.py      将加载界面嵌入桌面编辑器入口
└── Dockerfile                 将工作台和编辑器装入 DocumentServer 镜像
scripts/                       镜像构建、工具栏依赖检查和浏览器回归脚本
compose.yaml                   本机开发服务
compose.deploy.yaml            服务器部署、重启策略、持久化卷和健康检查
```

### 从哪里开始改

| 要改的内容 | 源码入口 |
| --- | --- |
| 工作台页面、文件列表、新建和上传 | [`studio/src/main.jsx`](studio/src/main.jsx)、[`studio/src/files.js`](studio/src/files.js) |
| 打开文件后的标题栏、分享、文档操作菜单 | [`studio/src/editor.jsx`](studio/src/editor.jsx)、[`studio/src/editor-header.css`](studio/src/editor-header.css) |
| 文字、表格、演示的工具栏或命令 | [`documenteditor`](editor/web-apps/apps/documenteditor/main/)、[`spreadsheeteditor`](editor/web-apps/apps/spreadsheeteditor/main/)、[`presentationeditor`](editor/web-apps/apps/presentationeditor/main/) 下的 `app/` 和 `resources/less/` |
| PDF、Visio、只读及受限模式的共用工具栏 | [`MagicDocReaderRail.js`](editor/web-apps/apps/common/main/lib/component/MagicDocReaderRail.js)；格式专属逻辑在 [`pdfeditor`](editor/web-apps/apps/pdfeditor/main/) 和 [`visioeditor`](editor/web-apps/apps/visioeditor/main/) |

工作台通过 `iframe` 打开编辑器。标题栏需要执行下载等编辑命令时，通过消息交给编辑器，由编辑器检查权限并调用 SDK。`editor/web-apps/` 是直接纳入仓库的上游源码和本地修改，克隆后不需要初始化子模块。

## 本机运行

需要 Git、Node.js 24、npm、Python 3、`zip`，以及带 Compose 的 Docker 环境。

```sh
git clone git@github.com:chaitin/MagicDoc.git
cd MagicDoc
sh scripts/build-image.sh
docker compose up -d --wait
```

启动后打开 [即应文档工作台](http://localhost:8084/studio/)。[`scripts/build-image.sh`](scripts/build-image.sh) 从**已提交的 `HEAD`** 编译工作台和五种桌面前端，生成 `magicdoc/editor:local` 镜像。修改源码后，要让改动进入本机服务，先提交，再重新运行构建和启动命令。

本机服务仅监听 `127.0.0.1:8084`。上传和新建的文件保存在 Compose 的 `examples` 卷；星标、最近打开和回收站状态保存在浏览器本地。`docker compose stop` 可停止服务并保留数据。当前分享功能复制本机编辑链接，尚未接入账号、跨设备邀请或文件权限管理。

## 用 Docker Compose 部署到服务器

服务器需要 Docker Engine 和 Compose v2。部署文件是 [compose.deploy.yaml](compose.deploy.yaml)。默认使用 `magicdoc/editor:local`，可直接复用上一步构建的镜像。若在另一台机器构建，选用与服务器 CPU 架构一致的构建环境，打包镜像后将压缩包和部署文件复制到服务器的同一目录。

```sh
# 构建机，在仓库根目录运行
sh scripts/build-image.sh
docker image save magicdoc/editor:local | gzip > magicdoc-image.tar.gz
```

```sh
# 服务器，进入存放 compose.deploy.yaml 的目录
docker image load -i magicdoc-image.tar.gz  # 本机已有镜像时可跳过
docker compose -f compose.deploy.yaml up -d --wait
docker compose -f compose.deploy.yaml ps
```

工作台默认监听 [127.0.0.1:8084/studio/](http://127.0.0.1:8084/studio/)。需要改配置时，在部署文件同目录的 `.env` 中设置相应变量，再执行上面的 `up` 命令。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `MAGICDOC_IMAGE` | `magicdoc/editor:local` | 可指定已加载的提交标签，或服务器有权拉取的镜像仓库地址和版本 |
| `MAGICDOC_BIND` | `127.0.0.1` | 通过服务器上的反向代理提供访问；需要内网直连时填服务器内网 IP |
| `MAGICDOC_PORT` | `8084` | 宿主机端口；同机已运行开发服务时可改为 `18084` |

工作台当前缺少用户登录和文件权限管理。对外提供服务时，将鉴权放在反向代理，并转发整个站点及 WebSocket 连接，包含工作台、编辑器和文件接口。

部署使用独立的 `magicdoc` Compose 项目。上传的 Office 文件、工作台文档数据库、编辑器状态、自动生成的 JWT 密钥和内置服务数据保存在命名卷中。更新镜像后再次执行 `up -d --wait` 即可复用这些卷。`docker compose -f compose.deploy.yaml down` 可移除容器并保留卷，`down -v` 会删除部署数据。

## 维护与许可

- [仓库协作约定](AGENTS.md)：修改边界、界面约定、已知回归及验证方法。
- [工作台开发说明](studio/README.md)：单独构建工作台、生成模板及数据存储。
- [编辑器维护说明](editor/README.md)：上游版本对齐、升级、镜像发布与回退。
- 工作台采用 [AGPL-3.0-only](studio/public/LICENSE.txt)。上游组件与素材的署名及许可见 [NOTICE](studio/public/NOTICE)；运行中的版本可从[关于与源码](http://localhost:8084/studio/about.html)下载对应源码。
