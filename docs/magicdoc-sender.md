# MagicDoc 代表当前用户调用其他服务

MagicDoc 可以同时作为来源（Sender）和目标（Target）。作为来源时使用当前工作台登录会话的用户 Access Token。作为目标时见 [OpenAPI 指南](magicdoc-openapi.md)。两个开关独立，管理员端口和普通 OIDC 登录都不依赖委托。

## 配置顺序

1. 使用 OIDC 和 HTTPS 部署，将下列变量放在 Compose 读取的环境文件中。启用 `deploy/compose.oidc.yaml`，按原部署方式更新 Studio 及 Nginx。只启用 Sender 即可先发布公钥。
2. 确认主站后端能通过 HTTPS 读取下方 JWKS 地址。主站必须信任文档站的证书链，证书覆盖回调主机名或 IP。不同来源客户端不能共享回调 Origin。反向代理保留此根路径，无登录、无重定向。
3. 在主站确认 registered_clients 授权模式，启用委托并生成委托签名密钥。登记文档客户端为 Sender，等主站成功同步相应 kid。核对已启用目标和业务 Scope，已登记的来源均可申请这些权限。仅在确需接收调用时再登记文档目标。
4. 启用会议目标并批准 `magicmeet.meetings.read`，核对会议端支持 DPoP 资源请求，填入实际会议地址和 Client ID。目标类型应为 meeting。客户端类型变更后需重新核对目标配置。
5. 用测试账号在来源文档站重新走一次标准 OIDC 授权。旧模式、增权前或同步前的登录不能依靠刷新令牌补齐授权。

```dotenv
MAGICDOC_SENDER=1
# 空值会关闭会议操作，保留公钥发布
MAGICDOC_MEETING_ORIGIN=https://meet.example.com
MAGICDOC_MEETING_CLIENT_ID=magicmeet
```

服务端仅接受无路径的 HTTPS Origin。配置了 MAGICDOC_OIDC_CA_FILE 时，可信 PEM 包需覆盖主站和会议站的证书链。禁止将用户输入的地址或客户端 ID 用作部署配置。

## 验证

```sh
curl -fsS https://docs.example.com/.well-known/magicchat-delegation-jwks.json
sh deploy/compose.sh exec -u ds editor magicdoc-studio delegation-check
```

第一项返回本服务的 P-256 公钥。第二项用容器实际信任链核对主站 Discovery，检查主站委托签名 JWKS 是否非空，无需用户凭据。没有验签公钥时检查主站委托开关、迁移确认及签名密钥。诊断成功仍须验证真实交换、目标端授权及撤销。

登录工作台后可在同源测试页面调用下方接口。两个 POST 都要求同源 Origin、有效会话、Content-Type 为 application/json 和空对象 `{}`，拒绝自定义目标、用户、Scope 和查询参数。

| 路径 | 作用 |
| --- | --- |
| `/studio/api/sender/meetings` | 使用会议客户端 ID 加 `-api` 作为 audience，调用 `GET /api/v1/meetings`。支持数组或 `{"items":[...]}`，仅返回 items 中的字符串 id、title、status。实际会议服务响应需联调确认 |
| `/studio/api/sender/meetings/revoke` | 撤销当前来源授权对该会议目标的委托，要求主站确认 delegation_target，不退出工作台。没有可用委托令牌时先尝试交换。撤销后如需再次授权须重新登录 |

```js
const response = await fetch('/studio/api/sender/meetings', {
  method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'
})
console.log(response.status, await response.json())
```

主站令牌交换和撤销分别处理一次 nonce 挑战，每次重新签名。委托 JWT 经主站专用 RS256 公钥、签发者、用户、来源、目标、Scope、有效期和公钥绑定校验后才用于资源调用。令牌仅在进程内按登录会话、父令牌摘要、目标、Scope 和公钥指纹缓存，提前 5 秒停止复用。请求按次签名，不跟随跳转，不回退到 Bearer。目标端仍须检查权限及撤销状态。

遇到 delegation_reauthorization_required 时核对目标及来源快照后重新授权。invalid_dpop_proof 需核对时间同步、公钥及回调 Origin。invalid_target 或 invalid_scope 需核对主站资源登记。禁止记录请求头、Token、Secret 和私钥。

## 密钥轮换

首次启动自动生成 ES256 密钥对。私钥用基于 OIDC Secret 的现有加密机制密封后存入 PostgreSQL 的 studio.sender_keys，绑定 issuer、Client ID 和文档 Origin。多个副本共享数据库及同一配置。每次读取当前密钥，无需重启。备份数据库和凭据时分开保管。

按顺序分别执行，切勿连续自动执行三步。

1. `sh deploy/compose.sh exec -u ds editor magicdoc-studio sender-keys prepare` 发布新旧公钥，仍用旧私钥。主站正常每 30 秒同步，快照最多有效 120 秒。核对主站已同步新指纹后再切换。
2. `sh deploy/compose.sh exec -u ds editor magicdoc-studio sender-keys activate` 切换新私钥并保留旧公钥，验证新交换和会议读取。
3. 等待至少 310 秒，再执行 `sh deploy/compose.sh exec -u ds editor magicdoc-studio sender-keys retire` 移除旧公钥。

重置 OIDC Secret 会使原密文无法解密。先核对 Secret 文件、备份和所有副本配置，排除误配。确已重置时停用旧凭据，使用新配置单次运行 `magicdoc-studio sender-keys replace-lost`，仅允许替换无法解密的记录。确认新公钥同步并重新登录。不要用此操作代替常规轮换。
