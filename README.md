# 即应文档 · MagicDoc

即应文档是基于 Euro-Office 的中文协作文档应用。用户可以在工作台新建文字文档、电子表格和演示文稿，或上传已有文件。桌面端为文字、表格、演示、PDF 和 Visio 提供定制界面；排版、公式计算、协同编辑和文件转换由 DocumentServer 提供。

## 项目结构

仓库分为两层：**`studio/` 管文件和导航，`editor/` 管打开文件后的编辑体验。** 例如，调整标题栏的「分享」按钮改 `studio/src/editor.jsx`；调整「插入表格」的交互则改文字编辑器源码。

```text
studio/                        工作台（React）
├── src/                       文件列表、新建入口、标题栏和编辑器容器
├── public/templates/          新建文件时使用的 Office 模板
├── server/                    Go 服务、PostgreSQL 表结构、登录、授权、协作与迁移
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

需要 Git、Go 1.25.5 或更新版本、Node.js 24、npm、Python 3、`zip`，以及带 Compose 的 Docker 环境。

```sh
git clone git@github.com:chaitin/MagicDoc.git
cd MagicDoc
sh deploy/init-env.sh
sh scripts/build-image.sh
docker compose up -d --wait
```

启动后打开 [即应文档工作台](http://localhost:8084/studio/)。[`scripts/build-image.sh`](scripts/build-image.sh) 从**已提交的 `HEAD`** 编译工作台和五种桌面前端，生成 `magicdoc/editor:local` 镜像。修改源码后，要让改动进入本机服务，先提交，再重新运行构建和启动命令。

开发容器默认为 `md-dev-editor` 和 `md-dev-pg`，可通过 `MAGICDOC_DEV_CONTAINER_PREFIX` 更换前缀。本机服务仅监听 `127.0.0.1:8084`。Office 原文件、历史文件和在线文档附件共用本地 `storage` 卷或私有 S3 桶，原生文档和工作台元数据保存在 PostgreSQL 的 `studio` schema；星标和最近打开状态保存在浏览器本地。`docker compose stop` 可停止服务并保留数据。默认匿名模式使用共享链接。需要账号和文件授权时请启用下方的即应登录。

## 用 Docker Compose 部署到服务器

服务器需要 Docker Engine 和 Compose v2。[服务器配置](compose.deploy.yaml)默认启动四个服务，仅工作台端口映射到宿主机。编辑器内置 Nginx，已有 WAF 或反向代理可直接回源，无需额外网关。

| 服务 | 默认容器名 | 启动后的镜像标签 |
|---|---|---|
| editor | `md-editor` | `magicdoc/editor:9.3.8` |
| postgres | `md-pg` | `postgres:16.16-alpine` |
| rabbitmq | `md-mq` | `rabbitmq:4.4.2-alpine` |
| redis | `md-redis` | `redis:7.4.12-alpine` |

[部署脚本](deploy/compose.sh)在启动前按 [上游版本文件](editor/upstream.env) 中的摘要获取 Euro-Office 官方镜像，给它添加本地标签，并在已有标签指向其他镜像时中止。无需构建或从远端拉取 `magicdoc/editor`。直接运行 `docker compose -f compose.deploy.yaml` 仍使用官方摘要，部分 Docker 版本会显示镜像 ID。

同机部署多套时，每套在自己的 `.env` 中设置不同的 `COMPOSE_PROJECT_NAME`、`MAGICDOC_CONTAINER_PREFIX` 和 `MAGICDOC_PORT`。例如 `MAGICDOC_CONTAINER_PREFIX=qa` 对应 `qa-editor`。升级已有环境请保持项目名，首次更名会重建容器并沿用原有数据卷。

Office 原文件与历史版本、在线文档的附件、图片和缩略图默认使用 `storage` 持久卷，可切换到 S3 兼容存储。升级已有环境前请阅读[存储配置、迁移和备份说明](docs/storage.md)。

PostgreSQL 的独立 `studio` schema 保存工作台内容、身份、权限和协作记录，DocumentServer 继续使用原有表，RabbitMQ 传递任务。Redis 以单独服务提供，并写入编辑器的连接配置。当前官方单节点版本默认使用内存保存在线协作状态，启动 Redis 本身不会把这些状态迁入 Redis。MagicDoc 的工作台、文档接口、桌面编辑器和中文字体以独立应用文件装载。[部署配置](compose.deploy.yaml)

**旧版升级**：原工作台如有 SQLite 数据，请先按照[迁移步骤](studio/README.md#迁移旧工作台)备份和导入。检测到未导入的旧库时 Go 服务会停止启动，防止误用空库。

**使用完整部署包**：将部署包解压到服务器，在包含 `compose.deploy.yaml` 的目录运行：

```sh
sh deploy/init-env.sh
sh deploy/compose.sh up -d --wait
```

包内已包含 `deploy/` 和预编译的 `magicdoc-assets/`。初始化脚本在本机 `.env` 中生成三个随机密码，重复执行会保留已有值。保存该文件以供重建及恢复使用。就绪后 `sh deploy/compose.sh ps` 应显示四个健康服务。

**从项目源码部署**：在完整 Git 克隆的根目录运行：

```sh
sh deploy/init-env.sh
sh deploy/compose.sh -f deploy/compose.source.yaml up -d --wait
```

首次启动时，`prepare-go` 使用官方 `golang:1.25-bookworm` 镜像构建 amd64 和 arm64 的 Go 服务，`prepare` 使用 Docker 官方 `node:24-bookworm` 镜像从当前已提交的 HEAD 编译资源，完成后退出。服务器需要能下载 Docker 镜像和构建依赖。再次运行会复用相同提交的编译结果。更新代码后，运行 `sh deploy/compose.sh -f deploy/compose.source.yaml up -d --force-recreate --wait` 以启用新版本。编译完成后可运行 `sh scripts/package-deploy.sh /tmp/magicdoc-deploy.tar.gz` 生成可上传到服务器的完整包。编译产物保存在部署目录的 `magicdoc-assets/`，更新基础镜像时需同步核对 `editor/upstream.env` 和 Compose 中的摘要。

若从旧版单容器部署迁移，保留原卷并先备份数据。三个外部服务使用新的数据卷；需要保留原有后台状态时，应先将 PostgreSQL 的数据库导出、恢复到新实例，并处理未完成的队列任务。

**访问服务**：默认入口是 [服务器本机的工作台](http://127.0.0.1:8084/studio/)。要让内网用户访问，可在部署目录的 `.env` 写入服务器实际的内网 IP 和端口，再执行启动命令：

```dotenv
MAGICDOC_BIND=192.168.1.20
MAGICDOC_PORT=8084
```

上述示例对应 `http://192.168.1.20:8084/studio/`。使用同机反向代理时可保留回环监听。默认允许匿名访问，可选接入下方的即应登录。工作台仍是共享空间，反向代理需配置 HTTPS 和访问控制，并转发整个站点及 WebSocket 连接。

```sh
sh deploy/compose.sh ps -a
curl -fsS http://127.0.0.1:8084/healthcheck  # 使用默认绑定时返回 true
```

部署项目名为 `magicdoc`。Office 文件、工作台数据库、编辑器状态、JWT 密钥和后台服务数据均使用命名卷，普通 `down` 会保留数据，`down -v` 会删除这些卷。升级已打包的部署时，沿用项目名和数据卷，解压新包后执行 `sh deploy/compose.sh up --force-recreate -d --wait`。

## 即应单点登录（可选，联调用）

启用后，独立窗口打开工作台或文档链接时，未登录用户可点击「使用即应账号登录」前往即应主站，登录后返回原页面。主站 iframe 仍会优先尝试静默登录。「我的文档」只列出当前账号创建的文件。「共享给我」列出获授权的文件。登录后新建的文件默认私有，所有者可在「分享」中授权其他已登录过本工作台的即应用户查看、编辑或撤销授权。默认链接仅供指定成员使用。所有者可开启组织内查看、组织内编辑或任何人只读，并设置有效期、密码和复制、下载、打印权限。将 `STUDIO_PUBLIC_LINKS=0` 写入 .env 并重建 editor 可关闭匿名链接。组织范围以同一个即应 issuer 为边界。收藏和最近打开记录按账号同步。

**历史数据与部署边界**：没有创建人记录的旧文件继续在「全部」中共享，未自动指定所有者。保留 OIDC 配置及入口访问限制。工作台检查 Office 编辑器入口与原文件下载权限，独立 DocumentServer 的附件直链、版本和已建立的协作连接还没有统一的权限撤销机制。新建及迁移后的 Office 文件由工作台统一读写，旧示例服务卷须保留到迁移和备份核验完成。请在受控网络使用。可选的即应通讯录、群聊和卡片接口见 [工作台说明](studio/README.md)。

1. 为即应和文档站分别配置稳定的 HTTPS 地址，确保文档容器能验证即应的 TLS 证书，主站能访问退出通知地址。外层代理应保留请求来源并关闭对 `/studio/auth/` 的查询串日志。
2. 在即应管理后台「设置 → OIDC 身份服务」启用服务并添加客户端，填写名称、Client ID 和集成 ID，按实际域名配置下表。保存后立即保管主站一次性展示的 Client Secret。使用旧公钥登记的客户端需在后台「重置 Secret」，此操作会使旧凭据和已有授权失效。

| 配置项 | 示例 |
| --- | --- |
| 登录回调 | `https://docs.example.com/studio/auth/callback` |
| Back-Channel Logout | `https://docs.example.com/studio/auth/backchannel` |
| 用户范围 | `openid profile` |
| 服务范围 | `identity.sessions.check` |

3. 在现有部署目录的 `.env` 追加以下配置。Issuer 按主站后台显示的值填写，文档地址不带 `/studio/`。将占位值替换为主站提供的 Secret，限制 `.env` 读取权限，勿提交到版本库。Compose 将该值作为 secret 提供给后端。

```dotenv
MAGICDOC_OIDC_ISSUER=https://chat.example.com
MAGICDOC_OIDC_CLIENT_ID=magicdoc
MAGICDOC_OIDC_ORIGIN=https://docs.example.com
MAGICDOC_OIDC_CLIENT_SECRET='替换为主站提供的值'
```

等待主站登记客户端时，可先配置 Issuer、Client ID 和文档站地址，将 `MAGICDOC_OIDC_CLIENT_SECRET=` 显式留空，保留 OIDC 配置启动。此时工作台显示即应登录入口，可以跳转主站。回调只校验并消费登录请求，不兑换令牌、不建立会话，页面提供重试入口。旧会话、匿名分享链接和文档接口均不可用。填入主站提供的 Secret 后，用下方命令加上 `--force-recreate editor` 重建文档服务。健康检查通过只表示服务已启动，需通过真实登录验证授权完成。

4. 启动和升级时都要加载 OIDC 配置。使用包含该功能的已提交源码时执行以下命令，使用预构建部署包时去掉 `-f deploy/compose.source.yaml`。

```sh
sh deploy/compose.sh -f deploy/compose.source.yaml -f deploy/compose.oidc.yaml up -d --wait
curl -fsS https://docs.example.com/studio/auth/session
```

如果在 WAF 或反向代理上终止 HTTPS，请保留原始 Host，支持 WebSocket 升级，并转发 `X-Forwarded-Proto: https`。当 `MAGICDOC_OIDC_ORIGIN` 为 HTTPS 时，编辑器也会按该主机名生成 HTTPS 跳转和下载链接，避免代理遗漏协议头导致浏览器拦截下载。容器内的 localhost 回调仍走 HTTP。

若主站使用内部 CA，在 `.env` 中设置 `MAGICDOC_OIDC_CA_CERT` 为已验证的根证书 PEM 文件路径，并在 `up` 前增加 `-f deploy/compose.oidc-ca.yaml`。OIDC 和下方可选的即应文档应用共用这套主站证书信任配置。

跨服务用户委托见 [MagicDoc 接收调用](docs/magicdoc-openapi.md) 和 [Sender 配置与轮换](docs/magicdoc-sender.md)。

可信后端按 IP 白名单管理目录、文档内容、权限和归属，见[独立管理员端口](docs/admin-api.md)。

工作台也需要启用 HTTPS 时，见[局域网自签 CA 与 HTTPS 切换步骤](docs/lan-https.md)。

仅在受控内网联调时，可将 `MAGICDOC_OIDC_LAN_HTTP_ORIGIN` 和 `MAGICDOC_OIDC_ORIGIN` 设为同一个已登记的 HTTP 私网 IPv4 地址（必须含端口）。此模式下文档请求和会话 Cookie 未加密，主站仍须使用 HTTPS。切回 HTTPS 时移除该例外。

匿名检查应返回 `{"enabled": true, "user": null}`。用浏览器打开文档链接验证登录和回跳。工作台的「退出即应文档」仅结束本地会话，主站仍在线时可再次免密登录。主站退出会触发签名通知，文档端还会在受保护请求时复核会话，缓存最长 5 秒。复核失败时拒绝访问。本地会话默认 7 天，剩余不超过 3 天时，前台操作可续到从当前起 7 天，同一次登录最多 30 天。主站会话先失效时，以主站为准。

在使用 `deploy/compose.oidc.yaml` 的部署中，可通过环境变量调整。独立打开、桌面端和 iframe 共用同一策略。未启用 OIDC 时仍沿用匿名模式。

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `MAGICDOC_SESSION_TTL` | `168h` | 登录或续期后的本地有效期 |
| `MAGICDOC_SESSION_RENEW_BEFORE` | `72h` | 进入续期窗口的剩余时间，开启续期时须小于 TTL |
| `MAGICDOC_SESSION_MAX_AGE` | `720h` | 从首次登录起算的上限，须大于或等于 TTL |
| `MAGICDOC_SESSION_SLIDING` | `1` | 设成 `0` 后停止滑动续期 |

时长使用 Go duration 格式，须为正整数秒的倍数，例如 `30m`、`12h`。修改后重建工作台容器。已有会话保留原到期时间，进入窗口后可按新配置续期，新的上限立即约束访问。详见[会话与授权恢复](studio/README.md#用户令牌)。

## 即应文档应用（可选）

已有可用的 OIDC 登录后，在即应管理后台「应用 → 添加」创建即应文档应用。使用独立的 App ID 和连接密钥，保留原有的 OIDC Client ID 和 Client Secret。应用通过 Studio 主动建立的 WebSocket 连接发送访问申请、接收聊天审批、通知申请人并投递在线文档的 @ 提醒，无需增加入站端口。主站反向代理需允许 `/api/app/ws` 升级为 WebSocket。

在权限为 `0600` 的部署目录 `.env` 文件中追加以下内容，替换两个占位值。连接地址默认沿用 OIDC Issuer 的主机与端口。如站点使用自定义代理路径，可指定同一主机和端口下的 WSS 地址。

```dotenv
MAGICCHAT_APP_ENABLED=1
MAGICCHAT_APP_ID=替换为主站应用UUID
MAGICCHAT_APP_SECRET='替换为应用连接密钥'
# MAGICCHAT_APP_WS_URL=wss://chat.example.com/api/app/ws
```

保留原来的部署参数，在 `up` 前追加 `-f deploy/compose.app.yaml`。以下示例使用包含该功能的预构建部署包。

```sh
sh deploy/compose.sh -f deploy/compose.oidc.yaml -f deploy/compose.app.yaml up -d --wait --force-recreate editor
```

Compose 使用 secret 挂载密钥，轮换后需重建 editor。首次联调建议使用两个测试账号，先向私有文档申请访问，再在应用私聊中选择「同意」并提交，确认申请人收到结果且能打开文档。工作台健康检查只验证 HTTP 服务。每套环境使用独立的应用 ID。详见[审批、@ 提醒与投递排障](studio/README.md#即应文档应用)。

访问申请优先私信有审批资格的文档创建人。创建人无资格时通知当前文档所有者或知识库所有者。其他管理员仍可在工作台审批，管理群成员不会逐人收到私信。

默认部署不加载应用配置。移除 `-f deploy/compose.app.yaml` 并重建 editor 可停用应用，工作台仍可审批。直接运行 Studio 时需显式启用 `MAGICCHAT_APP_ENABLED=1`，可设置 `MAGICCHAT_APP_SECRET_FILE` 从受限文件读取密钥，优先于 `MAGICCHAT_APP_SECRET`。

## 维护与许可

- [仓库协作约定](AGENTS.md)：修改边界、界面约定、已知回归及验证方法。
- [工作台开发说明](studio/README.md)：单独构建工作台、生成模板及数据存储。
- [编辑器维护说明](editor/README.md)：上游版本对齐、升级、镜像发布与回退。

### 对应源码与版权声明

访问部署站点的 `/studio/magicdoc-source.tar.gz` 可免费下载该版本的完整源码及构建脚本。[工作台源码包](http://localhost:8084/studio/studio-source.zip)单独提供工作台代码。使用其他部署地址时，将链接中的主机和端口替换为实际站点。

MagicDoc 的工作台采用 [AGPL-3.0-only](studio/public/LICENSE.txt)。Office 编辑器基于 [Euro-Office DocumentServer](https://github.com/Euro-Office/DocumentServer/tree/8f3597157ce1c91009f5bb9e20ffedb252742a92) 和 [web-apps](https://github.com/Euro-Office/web-apps/tree/f8d4506c130d06f9939dee66f939e0e5bce13b99)，定制了工具栏、加载界面、文档导航和演示转场。配套版本见 [upstream.env](editor/upstream.env)。

Euro-Office 源自 Ascensio System SIA 开发的 ONLYOFFICE。原始版权归 Ascensio System SIA（2009–2026）及 Euro-Office 贡献者（2026）所有。ONLYOFFICE 是 Ascensio System SIA 的商标。上游插图、图标集和文档内容采用 [CC BY-SA 4.0](studio/public/LICENSE-CC.txt)，字体及其他第三方组件各自的许可和署名见 [NOTICE](studio/public/NOTICE) 及相应目录中的许可文件。
