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

服务器需要 Docker Engine 和 Compose v2。运行服务直接使用 Euro-Office 项目的官方 `ghcr.io/euro-office/documentserver` 镜像，Compose 已固定镜像摘要。部署启动四个常驻服务：`editor` 运行工作台、Nginx、编辑和转换服务；`postgres`、`rabbitmq`、`redis` 分别使用 Docker 官方镜像并独立持久化。仅工作台端口映射到宿主机。PostgreSQL 保存转换任务和编辑记录，RabbitMQ 传递任务。Redis 以单独服务提供，并写入编辑器的连接配置。当前官方单节点版本默认使用内存保存在线协作状态，启动 Redis 本身不会把这些状态迁入 Redis。MagicDoc 的工作台、文档接口、桌面编辑器和中文字体以独立应用文件装载。[部署配置](compose.deploy.yaml)

**使用完整部署包**：将部署包解压到服务器，在包含 `compose.deploy.yaml` 的目录运行：

```sh
sh deploy/init-env.sh
docker compose -f compose.deploy.yaml up -d --wait
```

包内已包含 `deploy/` 和预编译的 `magicdoc-assets/`。初始化脚本在本机 `.env` 中生成三个随机密码，重复执行会保留已有值。保存该文件以供重建及恢复使用。就绪后 `docker compose -f compose.deploy.yaml ps` 应显示四个健康服务。

**从项目源码部署**：在完整 Git 克隆的根目录运行：

```sh
sh deploy/init-env.sh
docker compose -f compose.deploy.yaml -f deploy/compose.source.yaml up -d --wait
```

首次启动时，`prepare` 使用 Docker 官方 `node:24-bookworm` 镜像从当前已提交的 HEAD 编译资源，完成后退出。服务器需要能下载 Docker 镜像和构建依赖。再次运行会复用相同提交的编译结果。更新代码后，运行 `docker compose -f compose.deploy.yaml -f deploy/compose.source.yaml up -d --force-recreate --wait` 以启用新版本。编译完成后可运行 `sh scripts/package-deploy.sh /tmp/magicdoc-deploy.tar.gz` 生成可上传到服务器的完整包。编译产物保存在部署目录的 `magicdoc-assets/`，更新基础镜像时需同步核对 `editor/upstream.env` 和 Compose 中的摘要。

若从旧版单容器部署迁移，保留原卷并先备份数据。三个外部服务使用新的数据卷；需要保留原有后台状态时，应先将 PostgreSQL 的数据库导出、恢复到新实例，并处理未完成的队列任务。

**访问服务**：默认入口是 [服务器本机的工作台](http://127.0.0.1:8084/studio/)。要让内网用户访问，可在部署目录的 `.env` 写入服务器实际的内网 IP 和端口，再执行启动命令：

```dotenv
MAGICDOC_BIND=192.168.1.20
MAGICDOC_PORT=8084
```

上述示例对应 `http://192.168.1.20:8084/studio/`。使用同机反向代理时可保留回环监听。工作台没有用户登录和文件权限管理，公网部署需在反向代理上配置 HTTPS 和访问控制，并转发整个站点及 WebSocket 连接。

```sh
docker compose -f compose.deploy.yaml ps -a
curl -fsS http://127.0.0.1:8084/healthcheck  # 使用默认绑定时返回 true
```

部署项目名为 `magicdoc`。Office 文件、工作台数据库、编辑器状态、JWT 密钥和后台服务数据均使用命名卷，普通 `down` 会保留数据，`down -v` 会删除这些卷。升级已打包的部署时，沿用项目名和数据卷，解压新包后执行 `docker compose -f compose.deploy.yaml up --force-recreate -d --wait`。

## 维护与许可

- [仓库协作约定](AGENTS.md)：修改边界、界面约定、已知回归及验证方法。
- [工作台开发说明](studio/README.md)：单独构建工作台、生成模板及数据存储。
- [编辑器维护说明](editor/README.md)：上游版本对齐、升级、镜像发布与回退。
- 工作台采用 [AGPL-3.0-only](studio/public/LICENSE.txt)。上游组件与素材的署名及许可见 [NOTICE](studio/public/NOTICE)；运行中的版本可从[关于与源码](http://localhost:8084/studio/about.html)下载对应源码。
