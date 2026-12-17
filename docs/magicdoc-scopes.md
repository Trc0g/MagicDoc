# 即应主站调用 MagicDoc 的 OAuth Scope 指南

**v1 对接草案 · 2026-12-17**　适用于即应后端代表已登录用户调用 MagicDoc。下文定义双方拟采用的权限名称和校验规则，接口路径用于说明权限边界。已实现的路由、限制和请求示例见 [OpenAPI 联调说明](magicdoc-openapi.md)。

## 先看一个例子

张三在群聊里点「新建表格」，主站根据这次操作选择 Scope。

- 在已有目录创建空白表格，沿用目录默认权限，申请 `magicdoc.documents.create`。
- 创建时额外指定某个群可编辑，再申请 `magicdoc.permissions.write`。
- 给已有文档添加一个群，只申请 `magicdoc.permissions.write`。

**Scope 限定主站能代表用户执行哪些操作。MagicDoc 还会检查用户对具体资源的权限。** 即使令牌带有授权管理权限，只有查看权的张三也不能把自己改成编辑者。

主站负责把业务动作映射为所需的 Scope，并在签发时校验应用获批范围。MagicDoc 负责维护下表、检查接口及请求字段、判断实际资源权限。双方按完整名称匹配，区分大小写，不支持通配符、前缀匹配或隐式继承。写入权限不自动包含读取权限。

## Scope 速查

以下路径均相对于 `/openapi/v1`。每行列出单项操作所需的 Scope。组合操作取所需权限的并集，必须全部具备。表中列出可约定的完整范围，主站按已接入的功能逐项启用。

### 文档和正文

| Scope | 操作示例 | 权限边界 |
|---|---|---|
| `magicdoc.documents.read` | `GET /documents/{id}`、列表、批量查询、搜索 | 仅元数据，如标题、类型和打开地址，不返回正文片段 |
| `magicdoc.documents.create` | `POST /documents` | 在有创建权的目录新建空白文档、表格、幻灯片或 Markdown，使用默认权限 |
| `magicdoc.documents.write` | `PATCH /documents/{id}`、移动 | 修改标题等属性，移动时检查源和目标目录权限 |
| `magicdoc.documents.delete` | `DELETE /documents/{id}`、恢复 | 移入回收站或恢复，不含永久删除 |
| `magicdoc.content.read` | `GET /documents/{id}/content` | 读取正文、Markdown 和版本对应的章节索引、表格数据等内容 |
| `magicdoc.content.write` | 创建时写入初始正文、全量替换、追加、插入和章节替换 | 不含创建文件和修改成员权限 |
| `magicdoc.documents.export` | `POST /documents/{id}/export`、下载原件 | 仍受文档下载及导出策略限制 |

### 空间和目录

| Scope | 操作示例 | 权限边界 |
|---|---|---|
| `magicdoc.spaces.read` | `GET /spaces`、空间详情 | 仅返回用户可见的空间 |
| `magicdoc.spaces.create` | `POST /spaces` | 创建空间，绑定群组还需核实群管理资格 |
| `magicdoc.spaces.manage` | `PATCH /spaces/{id}`、归档 | 管理空间属性和归档状态，不含成员授权 |
| `magicdoc.folders.read` | `GET /folders/{id}/children`、目录详情及路径 | 读取可见目录结构，返回文档条目另需文档元数据读取权限 |
| `magicdoc.folders.create` | `POST /folders` | 在指定空间或父目录下创建子目录 |
| `magicdoc.folders.write` | `PATCH /folders/{id}`、移动 | 重命名、移动目录，检查源和目标权限 |
| `magicdoc.folders.delete` | `DELETE /folders/{id}`、恢复 | 移入回收站或恢复，不含永久删除 |

### 成员权限和分享链接

| Scope | 操作示例 | 权限边界 |
|---|---|---|
| `magicdoc.permissions.read` | `GET /resources/{type}/{id}/permissions` | 查询空间、目录或文档的直接授权和继承权限 |
| `magicdoc.permissions.write` | `PATCH /resources/{type}/{id}/permissions` | 新增、修改或撤销用户及群授权，调整权限继承，不含转移所有权 |
| `magicdoc.permissions.check` | `POST /permissions/check` | 批量判断当前用户可执行的操作，不允许枚举他人权限或成员列表 |
| `magicdoc.links.read` | `GET /documents/{id}/link` | 读取链接分享配置，不返回密码明文 |
| `magicdoc.links.write` | `PUT /documents/{id}/link`、关闭链接 | 开启、修改、重置或关闭分享链接，不含成员授权 |

## 主站按场景选取 Scope

| 业务动作 | 本次请求必须同时具备的 Scope |
|---|---|
| 在已知父目录下创建子目录 | `magicdoc.folders.create` |
| 展示群目录及其文档列表 | `magicdoc.folders.read` + `magicdoc.documents.read` |
| 根据群 ID 创建或获取绑定空间 | `magicdoc.spaces.create` + `magicdoc.spaces.read` |
| 创建空白文档并明确指定协作者 | `magicdoc.documents.create` + `magicdoc.permissions.write` |
| 创建会议纪要并填入正文 | `magicdoc.documents.create` + `magicdoc.content.write` |
| 创建会议纪要、填入正文并指定参会者权限 | `magicdoc.documents.create` + `magicdoc.content.write` + `magicdoc.permissions.write` |
| 判断当前用户能否编辑一批文档 | `magicdoc.permissions.check` |

**首批接入建议。** 若已知目标目录 ID，仅做创建目录、创建空白文档和设置成员权限，主站只需批准 `magicdoc.folders.create`、`magicdoc.documents.create`、`magicdoc.permissions.write` 三项。每次签发仍按实际动作选取。需要目录选择器时，再开通对应的读取权限。

创建请求携带 `grants`、独立权限设置或初始正文时，MagicDoc 在创建前检查全部附加权限。缺少任何一项，整次请求失败，不留下空文件或部分授权。主站只需传业务参数，不在请求体中指定操作人或声明 Scope。

## 令牌如何传递

1. 即应从当前已认证的主站会话确定操作人。业务后端按动作选择权限，签发模块校验调用应用、目标服务和获批清单。拒绝空集合、未知或未获批的 Scope。前端不能自行指定签发范围。
2. 即应使用现有 OIDC 模块的 [RegisterParent](https://github.com/dhsifss/MagicChat/blob/9cd98bc94373f252c1721ebe644ad29b8bc34d48/server/internal/application/oidcprovider/authorize.go#L294) 为目标客户端 `magicdoc` 登记父会话，取得该客户端的 `sid`。新增内部委托签发方法，复用现有签名密钥及 JWKS。无需用户再次走授权码流程。
3. 主站后端通过 HTTPS 发送 `Authorization: Bearer <access_token>`。MagicDoc 验证签名、签发方、受众、令牌类型、调用应用、有效期和会话，再检查 Scope 及资源权限。不要把令牌放进打开地址、聊天卡片或日志。

### 创建空白表格并授予群编辑权的示例

JWT 头使用 `typ=at+jwt`、`alg=RS256` 和当前签名密钥的 `kid`。下方为示例载荷，时间和标识仅作说明。正式签发时，`iss` 与部署环境的 OIDC Issuer 完全一致，`sub` 与 MagicDoc 登录用户标识一致，`sid` 使用登记返回值，`jti` 每次生成唯一值。有效期建议不超过 300 秒，且不超过父会话剩余期限。

```json
{
  "iss": "https://chat.example.com",
  "aud": "magicdoc-api",
  "client_id": "magicchat",
  "sub": "9cb25161-8a3e-43c6-8e7d-7d1160e54f07",
  "sid": "4f23d681921644fb835abf68de703d334f23d681921644fb835abf68de703d33",
  "scope": "magicdoc.documents.create magicdoc.permissions.write",
  "iat": 1800000000,
  "exp": 1800000300,
  "jti": "bf77776f-48b0-4549-b236-9d95aa16e082"
}
```

`client_id=magicchat` 标明调用方，`aud=magicdoc-api` 标明接收服务。多个 Scope 用单个 ASCII 空格分隔，顺序无关。令牌格式参考 [RFC 9068](https://www.rfc-editor.org/rfc/rfc9068.html)。

```http
POST /openapi/v1/documents HTTP/1.1
Host: docs.example.com
Authorization: Bearer <access_token>
Content-Type: application/json
Idempotency-Key: 8e5625b7-15c2-47ac-91af-4ad78b24c995

{
  "type": "sheet",
  "title": "产品规划",
  "folder_id": "folder_456",
  "grants": [
    {"principal_type": "group", "principal_id": "group_123", "role": "editor"}
  ]
}
```

本例只创建并授权。是否发送聊天消息由主站业务流程决定。`messages.documents.send`、`directory.memberships.check` 等属于 [MagicDoc 调用即应的集成协议](magicchat-integration.md)，使用另一受众 `magicchat-integrations`。两个方向的凭据和 Scope 分开管理。

## 联调验收

| 测试 | 预期结果 |
|---|---|
| 用户仅登录即应，首次从主站建文档 | 父会话登记后，MagicDoc 可通过现有会话检查识别同一用户，创建人正确 |
| 令牌只有创建权限，在有权目录新建空白文档 | 成功，按目录默认权限创建 |
| 同一令牌附带群授权 | 返回 `403 insufficient_scope`，指出缺少 `magicdoc.permissions.write`，无新增文档 |
| 有成员管理 Scope，用户本人仅可查看目标文档 | 返回 `403 permission_denied`，权限保持不变 |
| 只有元数据读取 Scope，尝试读取正文或导出 | 返回 `403 insufficient_scope` |
| 签发请求含未知名称、通配符或未经批准的权限 | 主站拒绝签发，不能自动扩大权限 |
| 提交 ID Token、其他受众的令牌或过期令牌 | 返回 `401 invalid_token` |
| 主站退出后，旧令牌仍在有效期内 | 验证退出通知和会话检查联动，失效确认后返回 `401 invalid_token`，记录实际失效延迟 |

联调时用 `request_id` 关联双方日志。遇到 `insufficient_scope` 检查业务动作及签发清单。遇到 `permission_denied` 检查用户的目录和文档权限，避免通过追加 Scope 绕过资源授权。
