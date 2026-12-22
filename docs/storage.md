# Office 文件、附件与图片存储

在线文档与独立 Markdown 的正文、协作记录、权限、文件名和引用保存在 PostgreSQL。Office 原文件和历史文件、附件、正文图片及缩略图写入本地磁盘或私有 S3 存储桶。独立 Markdown 使用文档内的相对路径引用图片和附件，复制时重写资源地址并复用存储对象。导入为在线文档的 Word 内嵌图片和 Markdown 导入器已接收的图片也会进入统一存储。远程图片仍受原有来源白名单限制。

## 部署

默认用本地磁盘，无需额外服务。在部署目录的 `.env` 中调整下列配置，重新创建 editor 容器后生效。多副本部署需让所有实例读到同一份文件并使用相同的配置。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| MAGICDOC_STORAGE_DRIVER | local | 选择新增文件写入 local 或 s3 |
| MAGICDOC_STORAGE_VOLUME | storage | Compose 命名卷或主机绝对路径，挂载到 /var/lib/magicdoc |
| MAGICDOC_ATTACHMENT_MAX_SIZE | 100MiB | 单个附件，最大 1GiB |
| MAGICDOC_IMAGE_MAX_SIZE | 20MiB | 单张图片，最大 64MiB |
| MAGICDOC_S3_ENDPOINT | 空 | 包含 http 或 https 的服务地址，不带桶名和路径 |
| MAGICDOC_S3_BUCKET | 空 | 预先创建的私有桶 |
| MAGICDOC_S3_REGION | us-east-1 | 签名区域，按供应商配置 |
| MAGICDOC_S3_PREFIX | magicdoc | 对象前缀，建议每套环境独占一个前缀 |
| MAGICDOC_S3_PATH_STYLE | true | MinIO 常用路径模式，虚拟主机模式设为 false |
| MAGICDOC_S3_ACCESS_KEY、MAGICDOC_S3_SECRET_KEY | 空 | 仅授予该前缀内读取、写入、删除对象的权限 |

使用宿主机目录时可设置 `MAGICDOC_STORAGE_VOLUME=/data/magicdoc`。官方镜像启动脚本为 ds 用户准备其下的 storage 子目录。开发环境使用派生镜像绑定现有目录时，需预先确保该子目录对容器中的 ds 可读写。直接启动 Go 服务可设置 `MAGICDOC_STORAGE_PATH` 指定绝对路径，默认 `/var/lib/magicdoc/storage`。

S3 兼容服务示例，密钥用部署环境的实际值替换，限制 .env 的读取权限，避免提交到仓库。

```dotenv
MAGICDOC_STORAGE_DRIVER=s3
MAGICDOC_S3_ENDPOINT=https://s3.example.com
MAGICDOC_S3_BUCKET=private-documents
MAGICDOC_S3_REGION=us-east-1
MAGICDOC_S3_PREFIX=magicdoc-test
MAGICDOC_S3_PATH_STYLE=true
MAGICDOC_S3_ACCESS_KEY=replace-me
MAGICDOC_S3_SECRET_KEY=replace-me
```

默认模式下，Studio 接收上传并以流式方式写入临时文件，校验大小和 SHA-256 后再写到目标存储。请预留容器临时磁盘空间，按并发上传总量估算。本地落盘还需要目标目录的临时写入空间。WAF 和反向代理的请求体上限要覆盖文件及 multipart 开销，建议至少多留 2 MiB。正文 JSON、Word 导入、OpenAPI 请求体和远程 Markdown 图片的原有限制仍单独生效。图片支持 PNG、JPEG、GIF、BMP、WebP、AVIF，最多 3200 万像素，长宽各不超过 32768。大尺寸 PNG、JPEG、WebP、AVIF 在能减小体积时生成最长边 960 像素的预览。WebP、AVIF 使用 PNG 预览，下载原图时保留原格式。导出 Word 或 PDF 时将这两种格式的图片转换为静态 PNG。服务端导出内嵌原图的总预算为 64 MiB。

## 在线文档的图片和附件直传直下

仅在 S3 模式下启用。直传和直下默认均关闭，可以分别打开。示例中 `MAGICDOC_S3_ENDPOINT` 仍指向服务端访问的原地址，浏览器使用独立的 HTTPS 域名。

```dotenv
MAGICDOC_S3_PUBLIC_ENDPOINT=https://assets.example.com
MAGICDOC_S3_DIRECT_UPLOAD=true
MAGICDOC_S3_DIRECT_DOWNLOAD=true
MAGICDOC_S3_UPLOAD_URL_TTL=900
MAGICDOC_S3_DOWNLOAD_URL_TTL=300
```

有效期单位为秒，允许 1 到 3600。公开端点只填源地址，不含桶名或路径。S3 凭据和桶保持私有。浏览器只拿到针对单个对象的短期签名。启用前核对以下条件。

- WAF 保留签名中的 Host、路径、查询参数和请求头，支持 PUT、GET、OPTIONS 和所需的请求大小。放行文档站来源的跨域请求及 Content-Type、x-amz-checksum-sha256 请求头。代理不缓存跳转和文件响应，日志中避免记录签名参数。
- S3 服务支持带 SHA-256 校验的单次 PUT、带校验值的 HeadObject 和条件 CopyObject。账号可以在同一前缀下访问 `uploads/` 和 `objects/`。建议额外为 `uploads/` 设置至少一天的过期清理规则。
- 上传时浏览器分块计算摘要，通过原图片或附件接口申请签名，直接 PUT 到临时对象，再向 Studio 确认。Studio 在申请和关联时复核权限，校验大小和摘要，复用已有对象或在桶内复制。图片需要回读以解码和生成缩略图。未完成上传由每小时的回收任务在过期一小时后清理。
- 正文继续保存文档内的稳定链接。已在当前 S3 存储的历史附件、原图和缩略图通过权限检查后返回 302，浏览器从对象存储下载。撤销权限会阻止获取新签名，已签发的下载链接在到期前仍然有效。
- 本地磁盘、旧客户端的表单上传、导入文档内嵌图片和 Office 协同保存沿用现有流程。关闭开关并重新创建 editor，刷新页面即可回到服务端中转，不需要迁移数据。

## Office 编辑和保存

Studio 为已授权的用户生成编辑配置。同一份文件在同一个编辑周期内共用 DocumentServer 的协作会话。文字、表格和演示的实时同步仍由 DocumentServer 处理。Studio 通过容器内回环地址提供原件，验证保存回调的签名和会话标识，再取回并校验完整文件。无需向公网代理 3017 端口或开放存储桶。

手动保存不切换协作会话。最终保存成功后，下次打开会使用新的会话标识。文档副本和原件可以复用同一份内容，后续编辑分别保存。下载和复制使用最近一次成功写入的版本。历史版本保留在存储中，暂未提供历史版本浏览或恢复界面。频繁保存大文件时需为不同版本预留容量。

工作台上传和保存回调的单文件上限为 1 GiB。WAF、DocumentServer 的转换限制和 OpenAPI 各自的大小限制仍然生效。部分转换和结构化编辑操作会在本机创建临时副本。

## 升级和迁移

1. 暂停新访问和 API 写入，让用户保存并关闭编辑器，等待 DocumentServer 处理完保存回调。备份数据库、示例服务文件卷、统一存储卷和相关 S3 对象。迁移期间保持停写，旧客户端的保存回调不会自动转到新存储。
2. 一起更新所有实例的 Go 服务、工作台资源和 Nginx 配置。保留原示例服务卷，默认路径为 `/var/lib/euro-office/documentserver-example/files`。切换 local 与 s3 时保留原磁盘挂载和 S3 配置，修改 `MAGICDOC_STORAGE_DRIVER` 并按原部署参数重新创建容器。切换驱动本身只改变新写入位置。
3. 在部署目录运行迁移。使用自定义 Compose 项目时沿用原项目名和环境文件。

```sh
sh deploy/compose.sh exec -T -u ds editor /usr/local/bin/magicdoc-studio storage-migrate
```

命令首先迁移工作台已登记的 Office 原件，包括回收站中的文件。根据 `storage_name` 在旧卷中查找唯一原件，将其与同名 `-history` 目录内的历史原件、差异包、变更记录等一起导入。每份文档单独提交，文档 ID、文件名、权限、目录和分享链接保持不变。未登记的文件不自动导入，旧卷中的文件不会被删除。文件缺失、同名来源不唯一或历史文件为符号链接时，修复源数据后重跑。再次切换存储后端时，当前版本和历史文件会一起迁移。

随后逐条处理旧附件、不同后端的文件和缩略图，并提取在线文档当前快照中的内嵌图片。执行时校验大小、回读目标文件并核对摘要。每条引用或每篇文档单独提交，成功后相应旧 bytea 置空，附件链接保持不变。出现错误时当前事务回滚，修复后可重复运行。含内嵌图的文档会前进一个版本，已打开的旧客户端需刷新。迁移保留历史协作记录。原数据库空间的回收按 PostgreSQL 的维护策略执行。

4. 确认未迁移的 Office 文档数为零，当前和历史文件均指向目标后端。抽查原件下载、多人编辑后重新打开、图片、文档副本和 Word 导出，验证后再恢复访问。第二次运行命令不应再移动已迁移的引用。

```sh
sh deploy/compose.sh exec -T postgres psql -U magicdoc -d magicdoc -c "
SELECT count(*) AS office_not_migrated FROM studio.files f
WHERE f.kind='office' AND NOT EXISTS
  (SELECT FROM studio.office_objects a WHERE a.doc=f.id AND a.slot='current');
SELECT o.backend, split_part(a.slot,'/',1) AS slot_type, count(*) AS refs, count(DISTINCT o.id) AS objects
FROM studio.office_objects a JOIN studio.storage_objects o ON o.id=a.object_id GROUP BY 1,2;
SELECT coalesce(o.backend, 'legacy') AS backend, a.is_image, count(*), sum(a.size) AS logical_bytes
FROM studio.document_attachments a LEFT JOIN studio.storage_objects o ON a.object_id=o.id
GROUP BY 1,2;"
```

S3 的 endpoint、桶名和前缀共同标记存储位置。迁移到另一个 S3 位置时，先迁回本地并完成核验，再配置新的位置迁出。更换本地目录需完整搬迁原目录。移除旧配置前确认已处理旧对象和备份。恢复旧版程序需同时恢复升级前备份，旧程序无法读取新对象引用。

## 访问与清理

- 客户端只持有工作台的文档内地址。附件下载检查文档下载权限，正文图片检查查看权限。每次图片缓存验证都重新检查权限。可以查看的图片内容也可以被查看者保存。桶和本地文件目录应保持私有。
- 同一后端内按摘要去重，副本拥有独立的文档引用，原件和缩略图都可复用。下载支持 HTTP Range。目标存储故障时请求报错，不会自动更换写入位置。
- 服务每小时执行清理。未插入正文或已从正文移除的引用保留 7 天，重新保存引用会取消清理。回收站中的文档保留引用。删除物理文件前再次确认没有任何 Office 当前版本、历史文件、原图、缩略图或附件引用，且对象至少 24 小时未被上传或复用。删除失败的对象会重试。每轮最多处理 500 条过期引用和每个后端 500 个对象。
- 可手动执行一轮同样的清理。开启 S3 版本控制时，旧版本的保留时间由存储桶策略决定。请勿给仍在使用的对象设置按文件年龄自动过期的策略。

```sh
sh deploy/compose.sh exec -T -u ds editor /usr/local/bin/magicdoc-studio storage-gc
```
