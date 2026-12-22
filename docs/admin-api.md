# 内网管理员 API

管理员 API 使用单独的监听端口，默认关闭。仅允许可信服务端调用，无需 Cookie、OAuth Token 或 DPoP。白名单内主机可读取和改写当前 issuer 的受管目录、文档、权限与归属，调用方应从可信用户记录取得 ID。不要暴露到公网、浏览器或普通工作台反向代理。

## 启用

使用包含本次 Go 代码的 Studio 构建，并保留 OIDC 配置以确定用户所属的 issuer 和文档链接的域名。无需启用 MAGICDOC_OPENAPI 或主站委托。直接运行时设置 MAGICDOC_ADMIN_LISTEN（例如 127.0.0.1:3018）和 MAGICDOC_ADMIN_ALLOWLIST。

也可以用 `studio admin` 单独启动管理进程，连接同一个 PostgreSQL，设置 MAGICDOC_OIDC_ISSUER 和 MAGICDOC_OIDC_ORIGIN 与工作台一致即可，无需主站密钥。独立模式不会启动用户端口或后台任务。设置 MAGICDOC_ADMIN_CERT 和 MAGICDOC_ADMIN_KEY 为服务端证书及私钥文件路径即可直接提供 HTTPS。二者均不设置时使用 HTTP，仅用于受控内网。容器启用 TLS 时另行挂载这两个文件并确保运行用户可读。

Compose 部署时将 `-f deploy/compose.admin.yaml` 加在现有所有 -f 参数之后，尤其是 HTTPS 覆盖文件之后。下例地址仅作示例，请替换为实际管理网卡和调用方地址。

```dotenv
MAGICDOC_ADMIN_BIND=192.0.2.20
MAGICDOC_ADMIN_PORT=18085
MAGICDOC_ADMIN_ALLOWLIST=192.0.2.10,192.0.2.32/30
```

Compose 默认仅在宿主机 127.0.0.1:18085 发布，容器内为 3018。白名单按 TCP 对端匹配 IP 或规范 CIDR，忽略转发头，拒绝带 Origin 或 Sec-Fetch-Site 的浏览器调用。缺失、错误的名单及 /0 会阻止已启用的服务启动。若 NAT、Docker Desktop 或代理把多个来源映射为同一 IP，不能通过放行共享网关区分调用方。请在保留真实来源的网络入口限制 IP。跨不可信网络请使用加密隧道。

## 创建接口

POST，Content-Type 为 application/json，请求体至多 1 MiB。三个接口均接受以下字段。

|字段|含义|
|---|---|
|owner_sub|必填，即应用户的 OIDC sub，小写 UUID。未在文档站登录过时创建本地身份映射，不向主站校验用户是否存在|
|title|必填，目录最多 100 字符，文档最多 160 字符|
|folder_id|目标父目录 ID，省略或 default 表示该用户的“我的文档”。支持在其他用户的受管目录下创建，默认继承目录权限，不接受群空间或旧版共享知识库根节点|
|markdown|仅文档接口可传，省略时创建空白文档|

以下示例使用同一用户。把第一步返回的 id 填入 FOLDER。

```sh
BASE=http://192.0.2.20:18085/admin/v1
curl -sS "$BASE/folders" -H 'Idempotency-Key: folder-001' \
  --json '{"owner_sub":"10000000-0000-4000-8000-000000000001","title":"会议记录"}'
FOLDER='替换为目录ID'
curl -sS "$BASE/documents" -H 'Idempotency-Key: rich-001' \
  --json '{"owner_sub":"10000000-0000-4000-8000-000000000001","folder_id":"'"$FOLDER"'","title":"周会","markdown":"# 周会\n\n- 待办"}'
curl -sS "$BASE/markdown" -H 'Idempotency-Key: md-001' \
  --json '{"owner_sub":"10000000-0000-4000-8000-000000000001","folder_id":"'"$FOLDER"'","title":"原稿","markdown":"# 周会"}'
```

documents 将 Markdown 导入在线富文本文档，markdown 保存为独立 Markdown 文件。首次成功返回 201 和 owner_sub、id。目录还返回 name、parent_id，文档返回 title、type、folder_id、web_url。

可选的 Idempotency-Key 至多 128 字节，按归属用户及接口隔离。相同请求重试返回 200 和已有资源，参数冲突返回 409。省略时每次新建。参数错误返回 400，来源或权限拒绝返回 403，目录不存在或不可见返回 404，方法错误返回 405。

## 上传、导入和下载

以下路径相对于 `/admin/v1`。用户端口不提供这些管理接口。文件经过管理员服务写入当前存储，调用方无需 MinIO 凭据。

| 方法 | 路径 | 用途 |
|---|---|---|
| POST | `/documents/upload` | multipart 表单上传一份原文件 |
| POST | `/documents/import` | JSON 传入可信来源的 HTTPS 文件地址 |
| GET | `/documents/{id}` | 获取当前文档详情 |
| GET | `/documents/{id}/download` | 下载已保存的文件 |
| POST | `/documents/{id}/images` | 给在线文档或独立 Markdown 上传一张正文图片 |
| POST | `/documents/{id}/attachments` | 给在线文档或独立 Markdown 上传一个附件 |

### 上传文件

`file` 和 `owner_sub` 必填。可选 `folder_id` 和 `title`，缺省使用原文件名。按文件名后缀确定类型，缺少对应后缀的标题会补上后缀。允许同名。上传到知识库时，`owner_sub` 指定创建人，返回的 `owner_sub` 为当前知识库所有者，`creator_sub` 为实际创建人。新文档继承父目录权限。

```sh
SUB=10000000-0000-4000-8000-000000000001
curl -fsS "$BASE/documents/upload" -H 'Idempotency-Key: chat-file-123' \
  -F "owner_sub=$SUB" -F "folder_id=$FOLDER" -F 'title=项目方案' -F 'file=@方案.docx'
```

支持 DOCX、XLSX、PPTX、PDF、VSDX，单文件最大 1 GiB，复用工作台文件格式校验。UTF-8 的 .md 文件上限 2 MiB，保存为独立 Markdown，换行统一为 LF。要把 Markdown 转成在线富文档，请使用 `POST /documents` 的 markdown 字段。

### 从 URL 导入

在管理员服务环境变量中指定 `MAGICDOC_ADMIN_IMPORT_ORIGINS=https://files.example.com,https://assets.example.com`，每项为完整 HTTPS 来源，非默认端口需写明。留空时拒绝所有 URL 导入。服务端校验 TLS 证书及连接地址，禁止跳转，不转发调用方凭据。拒绝回环、链路本地及共享地址，访问私网时需显式列出私网 IP 并使用匹配的 HTTPS 证书。下载超时为 5 分钟。请限制为受控文件服务，源地址应能直接返回文件主体。

```sh
curl -fsS "$BASE/documents/import" -H 'Idempotency-Key: import-456' \
  --json '{"owner_sub":"10000000-0000-4000-8000-000000000001","filename":"方案.docx","source_url":"https://files.example.com/files/456"}'
```

`filename`、`source_url`、`owner_sub` 必填，`folder_id`、`title` 同上传。可以传短期签名 URL，重试同一操作需保持原始请求参数，包括查询串。首次成功后重试不会重新下载源文件。白名单拒绝返回 403，不可获取的源文件或重定向返回 502。超限返回 413，未支持的后缀返回 415。

### 文档详情和原文件

上传、导入和详情使用相同的文档字段。已有的 `type` 取值为 word、sheet、slide、pdf、diagram、markdown 或 rich，`kind` 为 office、md 或 rich。`size` 是当前文件字节数，在线文档按 Tiptap JSON 计算。`url` 和 `web_url` 指向文档页面。

```sh
DOC='替换为返回的文档ID'
curl -fsS "$BASE/documents/$DOC"
curl -fsS "$BASE/documents/$DOC/download" -o 方案.docx
```

Office 和 PDF 返回最新已保存的原文件，Markdown 返回 UTF-8 文本，在线文档返回 Tiptap JSON。下载响应带 Content-Disposition。已回收文件和受管范围外的文件返回 404。

### 在线文档与独立 Markdown 的图片和附件

将 `DOC` 设置为独立 Markdown（`md`）或在线文档（`rich`）的 ID。两种类型共用 `/documents/{id}/images` 和 `/documents/{id}/attachments`，均使用 multipart 的 `file` 字段。Office 文件不支持这两个接口。图片按实际内容校验，支持 PNG、JPEG、GIF、BMP、WebP、AVIF，无法解码返回 415。图片和附件的默认大小限制分别为 20 MiB 和 100 MiB。

**保留原文位置**时，先创建文档，再并行上传资源，不传 `append`。上传只返回资源引用和当前版本，不改正文。将原文中的资源路径替换成各响应的 `href`，最后按版本整体写入正文。相同图片可以在本篇文档内多次引用。正文中未引用的资源可能在七天后被回收。

以下示例使用 curl 和 jq 导入一篇包含图片和附件的独立 Markdown。每次新导入应使用新的业务编号，重试相同的创建和上传请求时复用原编号。更新时以首次读取的版本为准，若返回 409，重新读取并合并并发修改，避免直接覆盖他人的编辑。

```sh
set -eu
JOB=meeting-2026-12-22
DOC=$(curl -fsS "$BASE/markdown" -H "Idempotency-Key: $JOB-doc" \
  --json '{"owner_sub":"10000000-0000-4000-8000-000000000001","title":"会议资料"}' | jq -er .id)
API="$BASE/documents/$DOC"
VERSION=$(curl -fsS "$API/content" | jq -er .version)
IMAGE=$(curl -fsS "$API/images" -H "Idempotency-Key: $JOB-img" -F 'file=@示意图.avif' | jq -er .href)
FILE=$(curl -fsS "$API/attachments" -H "Idempotency-Key: $JOB-att" -F 'file=@报价单.xlsx' | jq -er .href)
jq -n --argjson v "$VERSION" --arg img "$IMAGE" --arg file "$FILE" \
  '{version:$v,content:{format:"markdown",value:("# 会议资料\n\n![示意图]("+$img+")\n\n[报价单]("+$file+")")}}' | \
  curl -fsS -X PUT "$API/content" --json @-
```

**追加到末尾**时，使用 `?append=true` 在同一事务中上传并追加，版本加一。独立 Markdown 追加 `![图片名](href)` 或 `[附件名](href)`，通过协同更新同步。在线文档追加图片节点或附件卡片，已打开的协同客户端可能需要刷新。四个上传及导入 POST 均可使用 Idempotency-Key，同键同参数重试不会重复创建或追加，更换内容须使用新键。

```sh
curl -fsS "$BASE/documents/$DOC/images?append=true" -H 'Idempotency-Key: img-01' -F 'file=@示意图.png'
curl -fsS "$BASE/documents/$DOC/attachments?append=true" -H 'Idempotency-Key: att-01' -F 'file=@报价单.xlsx'
```

响应含资源 `id`、`name`、`ext`、`size`、`href`、`url`、文档 `version`，图片另有 `thumbnail_url`。文档和资源 ID 都是随机生成的 32 位小写十六进制字符串，URL 不带文件名后缀。文档内使用返回的相对路径 `href`，跳转访问时可用完整的 `url`。两个字段都指向工作台，不要拼接管理员域名。

| 资源 | 稳定访问路径 |
|---|---|
| 文档页面 | `/studio/docs/{docId}` |
| 原图 | `/studio/api/documents/{docId}/images/{imageId}` |
| 缩略图 | `/studio/api/documents/{docId}/images/{imageId}?thumbnail=1` |
| 其他附件 | `/studio/api/documents/{docId}/attachments/{attachmentId}` |

用户访问需要文档查看权限，下载附件还需要下载权限。没有缩略图时返回原图。图片和附件接口设置了 `Cross-Origin-Resource-Policy: same-origin`，主站不能依赖跨域 `<img>` 直接展示。S3 直下模式会在鉴权后跳转到短期签名地址，默认有效期 300 秒，由 `MAGICDOC_S3_DOWNLOAD_URL_TTL` 配置。调用方只保存稳定链接。复制文档后使用副本自己的资源链接。

## 目录和文档管理

以下路径相对于 `/admin/v1`。下表中的写请求使用 JSON，请求体最多 1 MiB。资源 ID 为创建接口返回的 id，Markdown 和在线文档共用 documents 路径。下表中的管理操作不支持 Idempotency-Key。管理员操作无需传用户令牌，调用方负责核实操作者业务权限。请勿将管理员端口透传给前端。

|方法|路径|用法|
|---|---|---|
|GET|/folders/{id}|返回 id、name、parent_id、owner_sub|
|GET|/folders/{id}/children|列出直接子目录和文档，包含不同所有者和限制继承的资源|
|PATCH|/folders/{id}|改名或移动，可在一个事务中同时完成|
|PUT|/folders/{id}/permissions|替换目录直接授权，可设置继承模式|
|PUT|/documents/{id}/permissions|替换文档直接授权，可设置继承模式|
|GET|/documents/{id}/content|读取在线文档或 Markdown 正文和版本|
|PUT|/documents/{id}/content|按版本整体替换正文|
|POST|/folders/{id}/transfer|转移知识库或个人目录的所有权|
|POST|/documents/{id}/transfer|转移个人文档的所有权|

### 列表与移动

个人根目录使用 `GET /folders/default/children?owner_sub=<即应用户UUID>&limit=50`，只列该用户直接拥有的顶层资源。查询 default 详情同样必传 owner_sub。default 不可修改或转移。一般目录以目录 ID 查询，不需要 owner_sub。返回 items、has_more 和可选的 next_cursor。下一次将 next_cursor 原样作为 cursor 传入，limit 默认为 50，范围 1–200。已回收资源、旧版无主目录、群空间及其子树不在管理范围内。

`PATCH /folders/{id}` 的两个字段至少填写一个。parent_id 传 default 移回当前所有者的个人根目录，传另一个目录 ID 则移动到该目录。禁止移入自己或自己的子树。移动保留创建人和直接授权，继承权限、所属知识库随目标位置重新计算。

```json
{"name":"周会记录","parent_id":"0801f0b0a3f3957a1bcd185048ee0f1d"}
```

### 直接授权与继承

目录和文档权限请求体相同。**PUT 全量替换直接授权**，必须传 grants，空数组清空直接授权。单次最多 100 个用户或群，使用即应 UUID，不能重复，不能把当前所有者列为协作者。服务不会向主站校验 UUID 的存在性。普通用户访问时仍沿用原有群成员检查。

```json
{
  "permission_mode":"inherit",
  "grants":[
    {"principal_type":"user","principal_id":"10000000-0000-4000-8000-000000000002","role":"viewer"},
    {"principal_type":"group","principal_id":"10000000-0000-4000-8000-000000000003","role":"editor"}
  ]
}
```

permission_mode 省略时保留现有模式。inherit 合并上级授权，restricted 截断上级授权。清空直接授权不会取消继承的访问权，也不会关闭已有分享链接。响应包含当前 permission_mode 和直接授权 grants。

### 读取、更新内容

在线文档默认返回 Tiptap JSON。加 `?format=markdown` 可导出 Markdown。MD 文档返回 Markdown 原文。读取响应含 version、format、value。PUT 只接受 Markdown，使用刚读取的 version，返回 id 和新 version。版本过期返回 409，调用方应重新读取并合并修改。在线文档完整替换后协同客户端需要重新加载，Markdown 往返可能丢失其无法表示的富文本格式。

```json
{"version":0,"content":{"format":"markdown","value":"# 新标题\n\n新的正文"}}
```

### 所有权转移

两个 transfer 接口都传新所有者的即应 UUID，返回 id 和 owner_sub。重复转给同一人不会再次修改。仅个人目录的转移不递归。知识库转移由新库主接管整棵目录树，包括受限内容。库内子目录或文档单独转移返回 409。原所有者失去所有者身份，仍可能通过父级、群或分享链接取得访问权限。新所有者原有的直接协作者授权会移除。其他直接授权、所在目录和链接保留。

```json
{"owner_sub":"10000000-0000-4000-8000-000000000002"}
```

## 知识库与目录

知识库是有所有者的顶级目录。POST /admin/v1/folders 传入以下 JSON 即可创建，不能同时指定 folder_id。

```json
{"title":"研发知识库","type":"knowledge_base","owner_sub":"10000000-0000-4000-8000-000000000001"}
```

省略 type 或传 folder 时创建普通目录。子目录和文档通过 folder_id 指向知识库或任意下级目录。创建与详情响应包含 type，知识库为 knowledge_base，parent_id 为 null。PATCH /admin/v1/folders/{id} 使用 {"type":"knowledge_base"} 原地提升，保留 ID、文档、直接授权及继承模式，同时失去原上级授予的权限。传 parent_id 可移回普通目录。旧版未登记所有者的共享知识库保持原有可见性。

### 创建人与管理权

创建请求沿用 `owner_sub` 指定创建人。创建响应、目录详情和子项列表中，`creator_sub` 为创建人，`owner_sub` 为当前管理归属人。知识库内两者可以不同。库内新建资源不会给创建人额外授权，主站如需授予访问权限，应通过知识库或目录的成员权限配置。历史记录优先取创建事件的操作人，缺少记录时以升级前的所有者为准。

移入知识库后，原个人所有权不再授予访问权限。跨库移动后由新库接管。工作台和用户委托接口只允许原知识库所有者或管理员移出库内内容，且须对目标位置有写入权限。移至个人目录后由操作人持有，独立管理接口移出时由原知识库所有者持有。原有直接授权、分享链接和创建人署名不会因移动而清除。

### 知识库管理员

通过 `PUT /admin/v1/folders/{知识库ID}/permissions` 设置管理员。仅知识库根节点接受个人的 `admin` 角色，支持多名管理员。群、子目录和文档的直接授权仍只接受 `editor` 和 `viewer`。示例请求会替换原有直接授权，需保留的管理员和普通协作者都要一起传入。

```json
{
  "grants": [
    {"principal_type":"user","principal_id":"10000000-0000-4000-8000-000000000002","role":"admin"},
    {"principal_type":"group","principal_id":"10000000-0000-4000-8000-000000000003","role":"editor"}
  ]
}
```

- 工作台和用户委托接口中，只有知识库所有者能任免管理员、转移整库、移动整库或删除整库。独立管理员端口仍由受信任的主站调用。
- 知识库所有者和管理员能管理普通成员，以及库内所有目录和文档，包括关闭继承的内容。可管理内容、分享、权限、移动、删除和恢复。工作台仅能删除空目录。下级资源仅保留创建人署名，创建人凭当前授权访问。权限响应中的有效角色可能为 `admin`。
- `restricted` 只截断普通继承。管理权随资源当前所在知识库计算。移出知识库后，原库管理权随之失效。将整库降为普通目录会清除该库的管理员授权，重新提升不会自动恢复。转移知识库后，原库主失去库主管理权，其他管理员保留。
- 此规则不适用于个人根目录、未登记所有者的旧版共享知识库和群空间。
