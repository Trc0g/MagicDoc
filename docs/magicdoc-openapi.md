# MagicDoc OpenAPI 联调指南

本页列出 Go 服务已实现的接口。完整权限规划见 [Scope 指南](magicdoc-scopes.md)。[OpenAPI 3.1 规范](openapi.yaml) 列出全部路由、请求模型和响应。x-required-scopes 标明基础权限，任务查询与取消按 x-scopes-by-operation 区分，创建时的附加权限见下文。

## 启用

部署包含本次源码的 Studio 服务、模板和 Nginx 配置。使用 OIDC Compose 覆盖文件时设置 `MAGICDOC_OPENAPI=1`。默认关闭，未启用 OIDC 时也返回 404。群授权还需 `MAGICDOC_OIDC_DIRECTORY=1`。仅通过受信任的 HTTPS 后端连接调用。

请求前缀为 `/openapi/v1`。仅接受即应委托 JWT 和每次新签的 DPoP 证明。写请求使用 `Content-Type: application/json`。普通 OIDC 登录及 MagicDoc 到即应的机器授权继续使用原有流程。

主站更新到 registered_clients 后，旧配置需要管理员明确确认新授权模型，旧授权需重建。已登记来源可对所有启用目标申请委托，MagicDoc 仍单独核对来源白名单。接收端拒绝旧的 admin_policy 声明。若还要代表用户调用其他服务，见 [Sender 配置、轮换和验证](magicdoc-sender.md)。

### 来源后端接入

1. 参考 [即应委托协议](https://github.com/dhsifss/MagicChat/blob/aa24f3dd73164b5eee5e94ac3fcd33a20edd616d/docs/server/oidc-service-delegation.md)。在主站登记来源 Sender，并将文档客户端设为 document 类型，启用目标资源、选择必要业务权限。主站从来源回调的 HTTPS Origin 自动同步公钥。MagicDoc 的机器授权仍需 identity.sessions.check，群授权还需在建立快照时和当前均具备 directory.memberships.check。
2. 使用来源客户端的标准用户授权建立委托快照。来源服务持有用户 Access Token、来源凭据和 DPoP 私钥，经 /oidc/token 的 Token Exchange 换取短期委托令牌。nonce 挑战由来源服务与即应处理。MagicDoc 作为资源端无需持有来源私钥。
3. 在 MagicDoc 配置 `MAGICDOC_DELEGATION_CLIENTS`，按逗号列出允许调用的来源 Client ID，默认仅 magicchat。配置 `MAGICDOC_OIDC_ORIGIN` 为外部访问的 HTTPS origin。网关需保留路径编码和两个请求头，不应记录凭据。仅支持根路径部署，不从 Host 或转发头拼接证明 URL。
4. 每次请求都签发新的 ES256 proof，包括网络重试和幂等重试。创建重试复用原 Idempotency-Key。不要将令牌、证明或私钥发送给浏览器。

```http
GET /openapi/v1/documents?limit=20 HTTP/1.1
Host: docs.example.com
Authorization: DPoP <access_token>
DPoP: <proof_jwt>
```

证明头为 typ=dpop+jwt、alg=ES256 和仅含公钥的 P-256 jwk。公钥 SHA-256 指纹按 RFC 7638 计算，必须与 access_token 中的 cnf.jkt 相同。以下为证明载荷示意，时间和随机值每次重新生成。

```json
{
  "jti": "f78bf4e8-0721-4270-a476-b82c2b2e871d",
  "htm": "GET",
  "htu": "https://docs.example.com/openapi/v1/documents",
  "iat": 1800000000,
  "ath": "<base64url(SHA256(ASCII(access_token)))>"
}
```

htu 使用规范化外部路径，排除查询和片段。ath 无 Base64 填充。证明 jti 使用至少 128 位随机性，长度 22–128 个可见 ASCII 字符。证明有效窗口为过去 60 秒到未来 5 秒。两个 JWT 分别限 8 KiB。JWT 必须使用委托专用 RS256、typ=at+jwt、kid，单一 aud 为目标 Client ID 加 `-api`（默认 `magicdoc-api`），有效时间最多 300 秒。签名验证只信固定 issuer 的 `/oidc/jwks?purpose=delegation`。服务按需读取 `/.well-known/openid-configuration` 中的 magicchat_delegation v1，能力不足时拒绝请求。公钥缓存最多一分钟，未知 kid 触发的刷新最多每秒一次。

在线检查在原 sessions/check、memberships/check 每项中附加委托 JWT 的 jti 作为 token_id。普通登录及委托分批，每批最多 100 项。授权租约上限 5 秒，含排队和传输。校验来源、受众、权限、到期时间以及密钥指纹。定向撤销由来源服务向即应 /oidc/revoke 发起，MagicDoc 经在线检查停止准入。不会将单令牌撤销转换为工作台退出。

### 防重放与恢复

所有实例使用同一持久化 PostgreSQL 主库和共享故障标记目录。默认目录为 `/var/lib/euro-office/documentserver/markdown/dpop`，进程可用 MAGICDOC_DPOP_STATE_DIR 覆盖。数据库账号须可读取 pg_control_system() 与 pg_control_checkpoint()。要求 fsync 开启、synchronous_commit 为 on 或 remote_apply。固定单主部署，不自动推断切换安全。高可用场景要求已确认写入不丢失的同步复制和受控选主。

每次调用先在独立事务登记证明指纹和 jti 摘要，保留至少两分钟。重复证明返回 401。存储异常、提交未知或主库身份变化触发 503 replay_store_unavailable，在数据库外留下 fault 文件，普通登录不受此锁影响。若标记写入失败，立即在网关隔离全部实例。禁止通过自动删除文件来恢复。

恢复时先停收全部验证实例的 OpenAPI 请求、停止任务处理并隔离旧写入方，核验数据库系统标识、时间线、数据库 OID、持久化及可靠时间。确认所有副本停收后至少等待 90 秒。期间如发生切换或时间异常，重新计时。确认历史完整后由运维备份并移除 fault，主库确实变更时同步重新核准 primary 标记，再逐台重启验收。授权历史出现回退时还须由即应重新激活委托、使旧绑定失效并重新授权。

单进程初始限制为 12 个并发请求、每秒补充 120 个请求额度、突发上限 240 个。429 或 503 时遵守 Retry-After 并更换 proof。同步请求使用一分钟及 JWT 到期时间中的更早截止。该限制是本地保护配置，不代表吞吐量承诺。

## 基础路由

| 方法及路径 | 所需 Scope |
|---|---|
| POST /folders | magicdoc.folders.create |
| GET /folders/{id} | magicdoc.folders.read |
| GET /folders/{id}/children | magicdoc.folders.read 和 magicdoc.documents.read |
| POST /documents | magicdoc.documents.create，携带 grants 数组时同时要求 magicdoc.permissions.write |
| GET /documents/{id} | magicdoc.documents.read |
| GET /resources/document/{id}/permissions | magicdoc.permissions.read |
| PATCH /resources/document/{id}/permissions | magicdoc.permissions.write |
| POST /permissions/check | magicdoc.permissions.check |

创建目录和文档时分别提供独立的 `Idempotency-Key` 请求头，长度 1 至 128 字节。同一用户在同一路径重试同一请求返回 200 和当前资源信息，首次创建返回 201，换参数复用键返回 409。重试不会重复添加已撤销的授权。

## 从创建到授权

1. POST /folders。省略 parent_id 时使用个人根目录 default。下级目录可使用上次返回的 id。OpenAPI 接受 default 和有权访问的托管目录，历史未标注归属的公共目录不开放。children 返回可见的直接子目录和文档。GET /documents、GET /folders/{id}/children 和 GET /spaces 使用相同的分页参数。limit 默认 50，范围 1 至 200，has_more 为 true 时将 next_cursor 原样传入下一次请求的 cursor。保持查询条件不变，跨页不保证快照一致性。GET /documents?ids={id1},{id2} 可批量读取最多 100 个文档的元数据，仅返回可见项，按 ID 排序，仍使用上述分页。GET /folders/{id}/path 需要 folders.read，按从上到下返回连续可见目录，遇到无权访问的父目录即停止。

```json
{"name":"产品规划","parent_id":"default"}
```

2. POST /documents。将 folder_id 替换成上一步返回的 id。支持 rich、markdown、sheet、slide、word 五种空白文档。成功响应包含 id、title、type、folder_id 和 web_url。打开 web_url 仍需工作台登录及权限校验。

```json
{
  "title":"版本计划",
  "type":"sheet",
  "folder_id":"11111111111111111111111111111111",
  "grants":[{"principal_type":"user","principal_id":"00000000-0000-4000-8000-000000000002","role":"editor"}]
}
```

3. PATCH /resources/document/{id}/permissions。仅所有者可读写直接授权。一次最多 100 个不同目标，事务内生效。grant 用 viewer 或 editor 授权或更新，revoke 不传 role。GET 返回 grants 数组。不会自动发送聊天卡片。

```json
{"operations":[
  {"action":"grant","principal_type":"group","principal_id":"00000000-0000-4000-8000-000000000003","role":"viewer"},
  {"action":"revoke","principal_type":"user","principal_id":"00000000-0000-4000-8000-000000000002"}
]}
```

**授权目标边界**　主站后端必须核实用户目标真实、可见且允许分享，群目标满足 can_share。使用主站小写 UUID。MagicDoc 没有调用者的通讯录令牌，用户授权按该 issuer 的 sub 建立映射，首次登录后更新资料。群授权会额外校验操作人当前的群成员身份。读取文档时重新按当前用户核验群关系。

4. POST /permissions/check。按输入顺序返回 results，每项包含 id 和 allowed 权限字典。仅查询当前用户，支持 1 至 100 份文档。delete 表示当前用户能把文档移入回收站。移入回收站和恢复均仅限所有者或管理员（含文档可管理成员与知识库管理员）操作，不含永久删除。删除和恢复均须另有 magicdoc.documents.delete Scope。share 指工作台的分享能力，成员管理接口要求所有者或管理员身份。

按文档 ID 查询权限和单独访问文档都计入同一主站下有效、免密码的组织分享。`orgView` 允许查看，`orgEdit` 允许查看和编辑。仅凭组织分享无法转分享或管理文档。委托请求不使用浏览器的密码凭证或公开分享令牌，保留当前用户已有的独立授权。群空间仍要求在群，回收或归档的内容不可访问。仅通过文档地址取得的权限不会让文档出现在列表中。

```json
{"checks":[{"type":"document","id":"22222222222222222222222222222222","actions":["view","edit","delete","manage","share"]}]}
```

错误返回 code 和 request_id。401 检查令牌及会话，403 insufficient_scope 检查 required_scope，403 permission_denied 检查资源角色，404 表示未启用、路径不存在或资源不可见。503 表示依赖暂不可用或会话租约已变化。创建请求重试沿用原幂等键。

## 群空间和目录继承

个人根目录为 default。群空间 ID 与其根目录 ID 相同。用下列请求按签发方和群 UUID 绑定空间，重复调用只返回已有空间，不覆盖名称或权限。

```http
PUT /openapi/v1/spaces/by-external/group/00000000-0000-4000-8000-000000000003
Content-Type: application/json

{"name":"研发群"}
```

首次创建需要 spaces.create、spaces.read、当前群成员资格及签名 JWT 中的 **admin_group_id**，其值等于目标群 UUID。主站须先核实群管理资格再签发该声明。即应 60dbd2e 尚未签发此项，首次建群空间和接管管理权会被拒绝。群主变更后，主站可代表新管理者调用 PUT /spaces/{id}/manager。请求必须具备 spaces.manage，携带目标群的 admin_group_id 声明并通过在群校验。接管人固定为令牌的 sub，无需请求体。重复调用幂等，只交接空间根目录管理权，子目录与文档所有者保持不变。群成员默认可编辑，所有访问均要求当前群成员身份，包括创建人。群外用户不能通过分享链接绕过群边界。归档空间或回收目录后，整个子树暂时不可访问，恢复后沿用原有授权。

目录与空间成员接口使用 /resources/folder/{id}/permissions 和 /resources/space/{id}/permissions。返回直接授权。文档与目录支持 PATCH 设置 permission_mode，inherit 合并直接和上级授权，editor 优先于 viewer。restricted 截断普通继承，保留自身所有者及直接授权。撤销直接授权后仍可能有继承权限。创建文档时可指定 restricted，需 permissions.write。空间本身的群成员默认编辑权限不受单独 viewer 授权降级。

移动仅支持同一空间内的操作，同时需要对应 write 和 permissions.write。复制文档需 documents.read 和 documents.create，复制目录还需 folders.read 和 folders.create。复制请求携带独立 Idempotency-Key，仅复制可见且允许复制和下载的内容，遇到禁止复制的可见文档整次回滚。目录复制超过 100 个可见条目（含根目录）自动转入后台任务，目标副本使用目标目录权限，不复制原链接和直接授权。

## 正文、下载和高级权限

创建 rich 或 markdown 文档时可附带 content，需 content.write。读取 /documents/{id}/content 返回 version、format 和 value，受复制策略约束。原生文档返回 Tiptap JSON，Markdown 返回文本。PUT 全量替换示例使用相同路径，版本不一致返回 409，重新读取后处理冲突。

```json
{"version":0,"content":{"format":"markdown","value":"# 会议纪要\n\n- 完成联调\n- 安排验收"}}
```

### Markdown 导入、读取与增量更新

主站生成在线文档时，POST /documents 携带以下 JSON。请求头仍需 Idempotency-Key。正文直接传字符串，整个 JSON 请求体最多 1 MiB。需要 documents.create 和 content.write，附带授权时再加 permissions.write。

```json
{
  "type": "rich",
  "title": "产品研发周会",
  "content": {
    "format": "markdown",
    "value": "[TOC]\n\n# 进展\n\n- [x] 完成设计\n- [ ] 联调\n\n# 决策\n\n> [!NOTE]\n> 下周复盘"
  }
}
```

type 为 rich 时，正文转换为在线文档的可编辑节点。type 为 markdown 时保留源文本，适合要求原始语法及空白不变的场景。以下路径均接在 /openapi/v1/documents/{id} 后。

| 方法 | 路径 | 行为 |
|---|---|---|
| GET | /content?format=markdown | 返回 version、format、value、length、sections，要求 content.read 和复制权限 |
| PUT | /content | 按版本全量替换 |
| POST | /content/append | 追加内容 |
| POST | /content/insert | 在 index 之前插入，index 等于 length 时追加 |
| PATCH | /content/sections/{section_id} | 替换当前标题及其下级章节，截止于下一个同级或更高级标题之前 |

写入要求 content.write 和文档编辑权限。追加和替换章节使用下方请求体。插入时另传整数 index。章节替换要包含新的标题。

```json
{"version":3,"content":{"format":"markdown","value":"## 测试结论\n\n已通过联调。"}}
```

在线文档的 index 以顶层内容块计数，Markdown 文件按源文本行计数，均从 0 开始。顶层标题索引 sections 的每项包含 id、level、title。请原样使用当前版本返回的 id，同名章节也有不同 id。版本变化后重新读取。发生 409 version_conflict 时先合并用户修改，再决定是否重试。正文写入不自动去重，调用超时后先读取最新内容。在线文档写入会更新协同版本，旧版本客户端需重新同步。

**格式保留范围**

- Goldmark 解析基础 Markdown、GFM 表格及对齐、删除线、任务列表、自动链接、脚注、定义列表和 Emoji。支持 ==高亮==、上标、下标、下划线、行内与独立公式、[TOC]、分页符和 GitHub 风格提示块。
- Mermaid 围栏代码在在线文档中保留可编辑源码，使用浏览器沙箱预览。最多同时预览前 12 个有效候选块，每块最多 30000 个字符。格式错误时可修改源码。导出 Markdown 仍保留围栏和语言标记。
- 文首 YAML 元数据以原文代码块保留，不自动修改文件属性。脚注使用正文标记及文末文字。部分行内 HTML 标签转换为已有格式，其他 HTML 以文本或源码显示。不会执行导入的脚本。
- 在线文档导出会重新生成 Markdown，可能改变空白、引用写法、列表符号、脚注位置等。合并单元格、复杂排版、非标准扩展无法保证无损往返。GET /content 不指定 format 时仍返回原生 Tiptap JSON 或 Markdown 文本。

**网络图片**

仅当写入在线文档时，Go 服务会按 MAGICDOC_MARKDOWN_IMAGE_ORIGINS 配置的可信 HTTPS 来源尝试下载并内嵌图片。默认留空，只保留替代文字和原始地址。多个来源用英文逗号分隔，例如 `https://images.example.org,https://media.example.org:8443`。来源应仅提供允许文档用户读取的公开图片。内网地址须显式配置私有 IP 字面量，证书必须匹配。禁止回环、链路本地地址和重定向，不携带主站 Token 或 Cookie。

单次写入复用重复 URL 的下载结果，最多尝试 12 个不同地址。只接受可解码的 PNG、JPEG、GIF、BMP、WebP、AVIF，单张最多 2 MiB、1200 万像素，内嵌数据合计最多 10 MiB。单次下载超时 2.5 秒，总时间预算 5 秒。失败时保留 Markdown 图片文字。读取、导出和 Markdown 源文件保存不主动下载图片。

### Office 正文

以下路径相对于 /documents/{id}。GET 要求 content.read 和复制权限。写入要求 content.write、可编辑角色和当前 version，冲突返回 409。Office 写入只支持 OpenAPI 新建或复制且尚未进入可编辑 Office 会话的草稿。收到 office_copy_required 时先复制到新文档，避免覆盖编辑器未回存的改动。建议先写完内容再把 web_url 发给用户。

| 路径 | 约定 |
|---|---|
| GET /sheets | 返回 sheets 名称数组与 version |
| GET /sheets/{name}/values?range=A1:B2 | 名称使用 URL 编码。返回二维字符串数组，公式以等号开头 |
| PUT /sheets/{name}/values | 矩形最多 10000 格，值为数字、布尔、字符串、null 或 formula 对象，行列数须与区域一致 |
| GET、PUT /word | paragraphs 为字符串数组，tables 为表格、行、单元格三级字符串数组。写入全量替换正文，先段落后表格，不保留原排版 |
| GET /slides、GET /slides/{slide_id} | 返回 slides 数组，包含页面 id、文字片段 texts 和 image_count |
| POST /slides | 传 version 和 1 至 12 个 texts 片段，返回 slide_id |
| PATCH /slides/{slide_id} | 传 version 和等长 texts 数组，或 image_index（从 0 开始）与同格式 PNG/JPEG 的纯 Base64 字符串 image |
| DELETE /slides/{slide_id} | JSON 请求体包含 version，至少保留一页 |

表格写入示例（同工作表引用，支持基础四则运算、SUM、AVERAGE、IF 等常用函数，不接受外部引用）

```json
{"version":0,"range":"A1:B2","values":[[1,2],[3,{"formula":"SUM(A1:B1)"}]]}
```

### 导出和后台任务

POST /documents/{id}/export 要求 documents.export 及下载权限。省略 format 返回原始 Office 文件、Markdown 源文件或原生文档 JSON。可选转换如下。

| 来源 | format |
|---|---|
| rich | html、txt、md、docx、pdf |
| markdown | html、txt、docx、pdf |
| sheet | ods、csv、pdf、json |
| slide | odp、pdf、png |
| word | html、txt、pdf |
| PDF | png |

跨格式转换使用 DocumentServer 的 x2t，进程并发上限为 2，单次超时 45 秒。CSV、图片和纯文本无法完整保留多工作表、多页或复杂样式。建议调用方验证输出内容。

目录复制或指定 format 的导出可附加 async=true 和 Idempotency-Key。202 返回 task_id、status。GET /tasks/{id} 查询状态、completed、total、result 和 error。仅发起人可访问，复制任务需 folders.read，导出任务需 documents.export。POST /tasks/{id}/cancel 可取消 pending 或 running 的任务，已开始的转换可能继续计算至提交前，取消后不发布结果。completed 后复制结果见 result，转换结果通过 GET /tasks/{id}/download 获取，重新检查下载权限，文件保留一小时。

后台保存发起人、来源客户端、委托 sid、token_id、到期时间和校验摘要，不保存完整令牌。执行和提交时复核委托状态，任务只能在原委托有效期内执行，最多五分钟。临时错误最多尝试三次。进程中断后任务领取满六分钟时检查过期并关闭，禁止自动借用其他会话继续。超时后先核对资源结果，确认任务失败后再用新委托和新幂等键提交。旧版缺少委托元数据的待执行任务不会放行。目录复制使用单个事务，失败整体回滚。

GET 或 PATCH /resources/document/{id}/policy 读取或设置复制、打印、下载、转分享及访问申请策略。GET、PUT 或 DELETE /documents/{id}/link 管理链接。PATCH 策略和 PUT 链接前先读取最新 revision，二者共享版本。expires 为 Unix 毫秒，0 表示永久。password 省略保留，空字符串解除保护。

- `orgView` 和 `orgEdit` 返回与文档 `web_url` 相同的固定地址 `/studio/docs/{id}`。同一即应主站登录的用户按当前范围访问，之前发出的文档地址也按新范围生效。组织内地址无法单独重置，兼容旧请求时忽略 `rotate`。如需停止组织内分享，请关闭链接或改为 `private`。
- 仅启用公开分享时可设置 `public`。公开地址带有 `#share=` 令牌，可用 `rotate=true` 重置，旧公开链接随即失效。禁止把含链接令牌的 URL 记录到日志。
- 关闭或到期后，链接接口不再返回 `url`。成员原有的独立授权继续生效。

```json
{"revision":0,"scope":"orgView","expires":0}
```

## 审计和 Webhook

工作台及 API 写操作在同一数据库事务记录变更。API 成功读取也记录到 studio.activity，使用 X-Request-Id 关联。actor 是本地用户标识，未建档的读取使用 unregistered 前缀和用户 sub。审计表不存正文、密码、令牌。请求失败回滚，不留成功事件。生产环境请制定日志保留和清理周期。

启用推送需同时配置 MAGICDOC_WEBHOOK_URL（受信任 HTTPS 地址）和 MAGICDOC_WEBHOOK_SECRET（至少 32 字节随机值）。保持 URL 为空即可关闭。开启后新增变更按资源发送，接收方请按 event_id 去重，按需重新查询资源状态。事件可能乱序或重复。普通 API 读取不触发推送。

```json
{"event_id":"42","event_type":"document.renamed","occurred_at":"2026-12-17T10:00:00Z","resource":{"id":"11111111111111111111111111111111"}}
```

接收端校验 X-MagicDoc-Timestamp（Unix 秒，建议允许 300 秒偏差），使用共享密钥对时间戳、英文句点和原始请求体拼接后的字节计算 HMAC-SHA256，以常量时间比较 X-MagicDoc-Signature 的 sha256= 前缀和小写十六进制摘要。成功返回 2xx。超时 5 秒，失败按指数退避，最多尝试 12 次。查询 attempts >= 12 AND delivered_at IS NULL AND next_try IS NULL 定位未投递事件，修复接收端后按 event_id 将 attempts 置 0、next_try 置 now() 可重放。

## 本地回归

在 studio/server 下对专用空 PostgreSQL 数据库运行测试。测试会建表并写入模拟账号和文档，勿指向业务库。DB_HOST、DB_PORT、DB_USER、DB_PWD 按测试环境设置。

```sh
STUDIO_TEST_DATABASE=magicdoc_test go test -race -count=1 ./...
STUDIO_TEST_DATABASE=magicdoc_scale STUDIO_SCALE_TEST=1 go test -count=1 -run '^TestScalePages$' -v
```

浏览器测试先在 studio 下运行 sh build.sh，确保 Node 能加载 playwright 且本机有 Chrome。给第一条测试命令加上 STUDIO_BROWSER_TEST=1，验证两个独立工作台会话打开 API 创建的文档、互相编辑和刷新。设置 STUDIO_X2T 为可执行转换器的绝对路径可追加四类文档的 PDF 输出检查。测试签发方为本地模拟服务。

规模测试在事务中构造 1 万用户、1000 个群授权主体、10 万文档、1 万目录、50 万条直接授权，目录深度 20。每类连续读 20 页，每页 50 项。测试仅统计 Go 分页函数及数据库查询，不包含真实主站会话、在群查询、HTTP 转发和并发请求，结果不可作为线上吞吐量承诺。

在 studio/server 下使用 `STUDIO_COMMONMARK_SPEC="$(go env GOPATH)/pkg/mod/github.com/yuin/goldmark@v1.7.13/_test/spec.json" go test -run TestMarkdownCorpus -v` 复核 CommonMark 样例。需要先安装 Studio 的 npm 依赖。测试校验转换前后产出的 ProseMirror 结构，未比较规范中的 HTML 输出。
