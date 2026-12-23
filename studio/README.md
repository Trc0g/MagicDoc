# 即应文档工作台

工作台负责文件入口、新建模板、星标及导航。文档直链 `/studio/docs/{id}` 使用独立的 `document.html`，不依赖工作台预热。普通直链在页面加载时请求 `GET /studio/api/bootstrap/{id}`，由服务端校验会话和文档权限，再一起返回当前身份、首份文档数据及可用的 Office 签名配置。分享链接先交换访问凭证。浏览器预渲染时等到页面激活再发请求。启动响应不能缓存，也不能提前请求可编辑文件的配置，因为打开编辑器会结束该文件的 API 草稿阶段。

Studio 通过 `DocsAPI.DocEditor` 创建 Office 编辑器 iframe。工作台为统一存储的文件签发编辑配置，DocumentServer 通过容器内的回调读取原件和保存结果。只有尚未迁移的旧文件可以回退到 `/example/editor`。工作台通过同源且校验来源窗口的消息与编辑器通信，不访问内部 DOM。工具栏和编辑命令位于 `../editor/web-apps`。修改启动流程后需要一起发布 Studio 页面、Go 服务、Nginx 配置和桌面编辑器资源。

发布及启动请见[仓库根 README](../README.md)。仅构建工作台时，在 `studio/` 下运行 `npm ci && sh build.sh`；此操作不会更新运行中的派生镜像。若需重新生成模板，运行 `python3 ../scripts/build-templates.py`（依赖 `openpyxl` 和 `python-pptx`）。Office 原文件、历史文件、附件与图片共用[本地磁盘或 S3](../docs/storage.md)，原生文档、账号收藏和访问记录保存在 PostgreSQL。回收站由服务端保存，移入后文档从工作台隐藏，恢复时回到原位置。此操作不永久删除原文件，也不会撤销已发出的 Office 原始文件链接。

Markdown 工具栏可上传图片和附件，也支持粘贴文件或拖放到源码区。上传成功后，编辑器在原位置插入 Markdown 引用。图片支持 PNG、JPEG、GIF、BMP、WebP 和 AVIF。下载原文只保存 Markdown 源码，其中的资源链接仍需在有访问权限的文档站内打开。

「新建 → Markdown」或上传 `.md` 会打开源码编辑器，可切换分栏和预览、复制本机协作链接、下载原文。它以 PostgreSQL 存储正文和有序编辑记录，客户端按版本确认修改并在并发时重排本地编辑。显示「已保存」后即可关闭；断线时保留当前页面或先下载副本。旧 Office 示例列表中的 `.md` 可通过上传创建可编辑副本。

「新建 → 文档」创建连续画布的原生在线文档，标题和富文本正文按独立 ID 保存到工作区 PostgreSQL。通过「新建 → 导入 Word」或文档菜单导入 .docx 为新的在线文档，通过「导出 Word」下载 .docx。转换覆盖常见正文格式、列表、表格和嵌入图片；分页、页眉页脚、图表、公式、修订与批注等 Word 专用结构可能简化或省略。普通上传可保留原文件并在 Office 编辑器中打开。

Office 文字文档可直接输入常用 Markdown 快捷语法：在空段落键入 `#` 至 `######` 再按空格设为对应标题；在段末输入 `**粗体**`、`*斜体*` 或 `~~删除线~~` 再按空格应用格式。DOCX 保存的是文字格式，源码编辑器则保留 Markdown 标记。端到端验证：在仓库根目录运行 `node scripts/check-markdown.cjs`（需要本机部署、Chrome、Playwright）。

### 在线文档与 Markdown 协同

两种编辑器共用 `src/collaboration/` 的调度、保存状态、在线人员和重连逻辑。在线文档通过 ProseMirror 处理富文本操作，Markdown 通过 CodeMirror 处理文本变更与选区。Office 使用 DocumentServer 原有的协同连接。

- 本地输入立即显示。正常联网且没有请求阻塞时，停顿 80 毫秒后发起同步，持续输入从首次待提交操作起最多缓冲 180 毫秒。输入法组词期间暂停正文提交和远端操作的应用，待上屏后恢复。粘贴、上传完成后优先提交。点击返回工作台会等待保存，切换窗口或关闭页面时只保证尽力提交，请以「已保存」为准。
- 光标和选区独立调度，按 120 毫秒间隔合并。位置映射以已确认版本为准。登录用户按账号去重，自己的其他标签页不会显示为他人光标。Markdown 预览隐藏选区并保留在线状态。关闭连接后移除对应光标，异常离线或 HTTP 客户端的在线状态约 15 秒过期。
- 一次只发送一批修改。服务端按版本确认，客户端用各编辑器的协同库合并未确认操作。丢失确认时按原版本重试。富文本继续随编辑操作提交完整正文。Markdown 仍逐操作记录版本，每批最多 100 个操作，在一个事务内只写一次最终正文。未确认的编辑保存在当前标签页内存中，断网时请保留页面。
- 同一段内的并发文字修改自动合并。同一位置插入或替换按提交顺序保留双方新增的文字，删除只覆盖操作时已存在的内容。合并时保持可编辑，不打开冲突弹窗。多人同时替换同一句时，结果可能需要人工润色。跨段落、表格等结构变化沿用 ProseMirror 的映射规则。
- 断线时保留未确认的操作，重连后自动追赶版本。权限撤销或无法衔接的版本缺口仍会保护未保存的内容并提示用户。

发布时一起更新前端、Go 服务和 `studio/nginx.conf`。反向代理或 WAF 需为同源路径 `/studio/api/collaboration/{rich|md}/{文档ID}` 转发 WebSocket 升级、原始 Host、Origin、Cookie 和查询参数，并正确传递 HTTPS 协议。登录用户的连接携带用于核对身份的账号 ID，服务端在握手和每次同步时校验身份和文档权限。

多人 WebSocket 编辑时，客户端先按文档排队读取增量，再基于最新内容提交。服务端最多为下一帧预留 120 毫秒，等待期间不持有数据库事务。网络慢、跨进程写入或 HTTP 回退时仍由 PostgreSQL 版本校验兜底。只读同步使用可重复读快照。正文、版本和操作记录仍在同一事务中写入，提交成功后才确认和推送。

同进程内的 WebSocket 连接可接收按当前会话和权限校验的增量。每份活跃文档最多缓存 64 条已提交的小操作，单条不超过 4 KiB，缺失部分从 PostgreSQL 获取。旧客户端继续接收提示。空闲时每 6 秒核对一次，独立管理员进程或其他实例写入的正文可通过这次核对补齐。在线人员和光标仅在同一进程内共享。WebSocket 不可用时回退到原有 HTTP 接口，每 800 毫秒轮询，后台按退避间隔重连。该功能不需要新增端口、Redis 服务或数据库迁移。

### 用户文件数据与身份接入

按[部署说明](../README.md)启用即应 OIDC 后，后端用 issuer 和 sub 映射内部用户，通过 HttpOnly Cookie 验证会话。用户访问令牌不发送到前端。收藏、最近打开保存在工作台数据库中，首次有旧记录时按账号导入一次，不导入匿名记录，不覆盖服务器已有记录。匿名模式仍使用浏览器存储。

有创建人的文件默认仅所有者可见。所有者可授权、移动、删除和恢复，可编辑成员可修改和重命名，可查看成员只读。多条授权取最高权限。没有创建人记录的旧文件仍共享。在线文档和 Markdown 使用登录身份标注协作光标。Office 的底层协作会话仍由独立 DocumentServer 管理。

### 即应分享扩展（待联调）

默认只在同一 issuer 的工作台账号之间授权。主站开放对应接口并允许客户端申请下列 scope 后，在 .env 中设置 `MAGICDOC_OIDC_DIRECTORY=1`。需要向会话发送卡片时另设 `MAGICDOC_OIDC_CARDS=1`。重建 editor 并重新登录后生效。无需部门接口。

主站需支持统一通知接口并批准用户范围 `messages.documents.send`。文档卡片使用当前用户的授权，无需配置通知应用、应用入群或文档权限回调。主站未升级时保持 `MAGICDOC_OIDC_CARDS=0`，个人和群授权可以独立使用。

工作台后端使用当前用户的 Bearer Token。两个 GET 接口都接受 cursor 参数，返回 items 数组及 next_cursor（为空或省略代表结束）。主站应根据令牌确定调用者，并检查 scope 和可见范围。

| 接口 | Scope | 最小示例 |
| --- | --- | --- |
| GET /integrations/v1/users | directory.users.read | `{"items":[{"sub":"u1","name":"张三"}]}` |
| GET /integrations/v1/groups | directory.groups.read | `{"items":[{"id":"g1","name":"研发群","member":true,"can_share":true,"can_notify":true}]}` |
| POST /integrations/v1/notifications | messages.documents.send | `{"sent":2}` |

用户 sub 必须与登录时的 OIDC sub 一致，可选 HTTPS avatar。群 ID 应稳定且不可复用。groups 必须覆盖调用者当前加入的所有相关群，包括禁止其分享的群。分享时要求 member 和 can_share 为 true，群通知另要求 can_notify 为 true。退群后移除该条目或返回 member 为 false。群列表仅用于选择目标和筛选候选群，文档访问需要独立核对成员关系。

授权提交成功后，勾选发送卡片才会调用通知接口。下例简写用户和群 ID，实际请求使用主站返回的 UUID。

```json
{"integration_id":"magicdoc","message_type":"document","title":"需求说明","format":"document","resource_id":"d1","targets":[{"type":"user","id":"u1"},{"type":"group","id":"g1"}],"operation_key":"unique-operation-id"}
```

主站按发送者与 operation_key 去重，校验发送者能否向各目标发消息，返回成功目标数量 sent。卡片链接本身不授予权限。发送失败时保留已提交的授权并提示用户。

### 会话和群权限批量校验

接口格式与压测目标见[即应接口交付清单](../docs/magicchat-integration.md)。主站应分别批准两个服务权限，工作台通过 client_credentials 分开获取服务令牌。启用通讯录前请确认成员关系接口可用。

| 场景 | 服务接口 | Scope |
| --- | --- | --- |
| OIDC 登录、受保护请求、用户令牌续期 | POST /integrations/v1/sessions/check | identity.sessions.check |
| 通讯录开启后校验群来源的文档权限 | POST /integrations/v1/memberships/check | directory.memberships.check |

每个 Go 进程按客户端维护两条独立队列。相同 subject 和 sid 的会话请求合并，群校验另按 group_id 区分。每批最多 100 条，满批直接调度，小批等待约 3 毫秒，每个接口最多并发 32 批。服务令牌获取和校验请求各限时 1 秒，调用方等待共享结果最多 2 秒。多副本各自缓存，容量估算需考虑实际批次填充率。

会话需要四个有效标志以及整批、单项和父登录有效期。工作台取最早截止时间，从请求发起算起最多 5 秒。每 200 毫秒检查近期活跃的缓存，通常提前 0.8～1.2 秒错峰续期。缓存只保存在进程内，重启后重新验证。超时、缺项、重复项不会延长旧结果。会话到期未确认时返回 503，明确失效时清理登录。退出通知同时清除本进程对应的会话及群校验结果。

单篇文档只核对可能提升权限的群。所有者和已获个人编辑权的用户跳过群查询。工作台列表先取轻量群 ID，再与本地已授权群求交集并批量复核。成员关系确认失败只移除该来源，保留独立有效的个人授权。Studio 在事务提交前复核已使用的校验结果。独立 DocumentServer 已建立的连接和在途下载仍需单独联调撤权时限。

在 studio/server 运行 `STUDIO_CHECK_BURST=1 go test -count=1 -run TestCheckBatches -v` 可使用本机模拟主站校验 1 万个会话及 3 万对群关系的拆批与缓存。该测试不含真实主站数据库和持续压测。

### 用户令牌

登录后即使通讯录关闭，也会将用户令牌对用 AES-256-GCM 加密保存在 PostgreSQL，密钥从客户端密钥派生并绑定部署配置。轮换客户端密钥后建议重新登录。沿用 `POST /oidc/token` 的授权码和 refresh_token 流程，返回 access_token、轮换后的 refresh_token 和以秒计的 expires_in。服务启动及每 15 秒扫描到期任务，通常提前 60 秒刷新，短期令牌在有效期过半时进入刷新队列。先通过现有 sessions/check 校验父会话。刷新结果不确定时不会重放旧 refresh_token。注销时随会话清除令牌。刷新不能突破主站的父会话和授权绝对期限。

工作台每 5 秒检查一次会话。检查、自动同步和后台令牌刷新均不延长本地登录。前台点击、输入、滚轮和 Office 编辑状态变化会触发同源 `POST /studio/auth/activity`，默认每个标签页每分钟最多一次。服务端核对 Origin、账号、主站登录和本地期限，只有在续期窗口内才更新 PostgreSQL 和 HttpOnly Cookie。升级前的会话按原 24 小时期限推算首次登录时间。

即应的单次授权有 24 小时上限。授权满 23 小时或访问令牌已缺失、过期时，可见页面通过 `POST /studio/auth/renew` 尝试 `prompt=none`。同一会话每 5 分钟最多发起一次。回调校验原 Cookie、用户和主站 sid，只更新授权，不改变登录期限。浏览器阻止跨站 Cookie 或主站要求交互时，可从分享或目录权限面板在新标签页重新授权。登录失效且有未保存内容时请保留原标签页，只有原账号重新登录后才能继续同步。

iframe 首次打开或本地登录失效时，工作台调用同源 `POST /studio/auth/silent`，在隐藏框架中使用 `prompt=none` 尝试登录一次。服务端绑定发起时的 Cookie，已打开的编辑页还绑定原账号。回调后工作台重新检查本地会话。主站要求交互、第三方 Cookie 被阻止或账号不匹配时，页面保留登录入口，不循环跳转。独立窗口仍走常规登录流程。公开分享链接的访客访问保持不变。

### 链接与高级权限

默认仅限指定成员。所有者可开放组织内查看、组织内编辑、任何人只读。组织指同一即应 issuer 下已登录的用户，未按部门或租户细分。同一主站服务多个独立组织时，请先确认身份边界。公共链接受 `STUDIO_PUBLIC_LINKS` 控制，设为 0 后既有公共链接也停止生效。

链接随机值放在 URL 片段，前端用 POST 兑换绑定单个文件及账号的 HttpOnly Cookie。访问密码用 bcrypt 存储。关闭、重置链接或修改密码会撤销旧凭证，过期时间按服务端时钟判断。个人和群组授权独立保留。授权中最高角色生效，临时链接本身不产生永久的「共享给我」记录。

所有者在分享面板处理访问申请。允许编辑者再分享后，编辑者可以新增查看者。复制、下载和打印各自支持仅所有者、可编辑成员及所有者、所有可访问的人。工作台检查原文件下载并将权限写进 Office 的签名配置。原生文档的复制、前端导出和打印通过浏览器界面限制，无法阻止截图或提取已传输到客户端的正文。

### 迁移旧工作台

Go 服务复用 Compose 的 PostgreSQL，默认数据库为 magicdoc，表位于 studio schema。无需第二个数据库容器。Office 卷与原始 ID 保持不变。升级前请暂停写入并在私有目录备份，宿主机需安装支持 JSON 输出的 sqlite3 命令。仅一次性导出使用旧数据库工具。

1. 在旧版仍运行时准备新部署资源。源码部署执行 `docker compose -f compose.deploy.yaml -f deploy/compose.source.yaml run --rm prepare`，预构建包直接解压。先备份旧部署目录和数据库，保留原版部署脚本和应用文件。
2. 在仓库根目录运行以下命令。请勿将备份放到网站静态目录。容器名适用于默认部署项目。

```sh
set -eu
umask 077
backup=$(mktemp -d)
docker exec magicdoc-editor-1 supervisorctl stop magicdoc-markdown
docker cp magicdoc-editor-1:/var/lib/euro-office/documentserver/markdown/. "$backup/"
sqlite3 "$backup/workspace.sqlite3" 'PRAGMA quick_check'
sh deploy/import-workspace.sh "$backup/workspace.sqlite3"
```

3. 按原部署的 Compose 文件组合重建 editor，保留 OIDC 和自签 CA 配置。核对 `studio.files`、`studio.changes`、`studio.archived_changes`、`studio.user_file_state` 及工作台登录。导入在一个事务中核对记录数，没有对应正文的编辑记录单独归档。导入程序拒绝覆盖非空工作台。导入失败且旧容器尚在时，执行 `docker exec magicdoc-editor-1 supervisorctl start magicdoc-markdown` 即可恢复旧服务。切换后新写入只在 PostgreSQL，回退前必须先处理增量数据。

### 测试服务端

在 studio/server 下运行 `go test ./...` 和 `go vet ./...`。用独立的 PostgreSQL 测试库设置 DB_HOST、DB_PORT、DB_USER、DB_PWD 和 STUDIO_TEST_DATABASE 后运行 `go test -race -count=1 ./...`，会写入测试账号及文档。OIDC、群组和消息接口使用本地模拟主站。没有配置测试库时跳过数据库集成用例。

在仓库根目录运行 `node --test scripts/check-collaboration-scheduler.mjs studio/src/collaboration/conflicts.test.mjs` 验证调度时序。构建工作台并配置隔离测试库后，在 `studio/server` 运行 `STUDIO_BROWSER_TEST=1 go test -tags nodynamic -count=1 -run 'TestCollaboration|TestMarkdownBatchConflict|TestPresence' .`。浏览器场景需要本机 Chrome 和 Playwright，覆盖双用户协同、输入法、确认丢失、HTTP 回退、重连和权限降级。独立部署的匿名测试环境可另外运行 `scripts/check-markdown-presence.cjs` 检查光标与选区。

在上述隔离测试环境中运行 `STUDIO_LOAD_USERS=10 go test -tags nodynamic -count=1 -v -run '^TestCollaborationLoad$' .` 可复测 2 至 20 个独立 Chrome 会话。每人编辑独立的一行，预热后每 500 毫秒输入一个字符，共 12 轮。测试每 25 毫秒采样一次正文 DOM，输出本地和其他会话可见延迟的 P50、P95 和最大值（毫秒），并检查各端正文和重新打开的结果。

### 会话失效

工作台每 5 秒复核一次登录，标签页重新显示、窗口获得焦点和网络恢复时也会检查。浏览器可能推迟后台定时器。收到文档 API 的 401 时锁定页面，其他标签页收到通知后独立验证身份。网络错误和 503 不触发注销。

在线文档和 Markdown 有未保存内容时，在原标签页内存中暂停同步。请保留该标签页，在新标签页登录原账号后返回继续编辑。关闭或强制刷新页面可能丢失这些内容。Office 文件的保存仍由独立的 DocumentServer 处理。

构建工作台后，在仓库根目录执行 `node scripts/check-session-expiry.cjs`，使用 Chrome 与 Playwright 模拟过期、切换账号和恢复编辑。
