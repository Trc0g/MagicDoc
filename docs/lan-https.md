# 工作台局域网 HTTPS

适用于官方镜像、已启用即应 OIDC 的 Compose 部署。以下示例使用固定 IPv4 地址和原端口。需 Docker Compose 2.24.4+ 和 OpenSSL 3。先确认 .env 中 MAGICDOC_BIND=0.0.0.0、MAGICDOC_PORT=18084。

在仓库根目录首次运行 `sh deploy/init-lan-https.sh 10.10.4.141`。脚本创建本地自签 CA 和含 IP SAN 的服务证书，已有配置会拒绝覆盖。CA 有效期 5 年，服务证书 365 天。仅分发 `.env.magicdoc-tls/ca.crt`，通过可信渠道核对 SHA-256 指纹。将 ca.key 安全离线保管，勿分发私钥。IP 变更或服务证书到期前需用同一 CA 重新签发并重建 editor。

## 切换前

1. 在访问工作台的设备和即应后端实际使用的信任库中信任上述 CA。MagicDoc 验证即应使用的 MAGICDOC_OIDC_CA_CERT 保持原值。
2. 即应 magicdoc 客户端增加登录回调 `https://10.10.4.141:18084/studio/auth/callback`，过渡期保留旧地址。
3. 在切换窗口同步更新后台注销地址 `https://10.10.4.141:18084/studio/auth/backchannel` 和文档服务根地址 `https://10.10.4.141:18084`。调用 OpenAPI 的 DPoP htu 使用相同 HTTPS 根地址和请求路径。
4. 提醒用户保存并关闭编辑页面。同端口切换后旧 HTTP 链接不能自动跳转，需更新已有书签和卡片链接。

## 启用

以下示例沿用 .env.oidc 和即应内部 CA 配置。若 OIDC 变量均在 .env，去掉第二个 --env-file 及对应文件名。若即应使用公共可信证书，去掉 compose.oidc-ca.yaml 对应的 -f 参数。

```sh
docker compose --env-file .env --env-file .env.oidc --env-file .env.https \
  -f compose.deploy.yaml -f deploy/compose.oidc.yaml -f deploy/compose.oidc-ca.yaml \
  -f deploy/compose.https.yaml up -d --wait
curl --cacert .env.magicdoc-tls/ca.crt https://10.10.4.141:18084/healthcheck
```

打开 https://10.10.4.141:18084/studio/ 验证登录、编辑测试副本、保存重开、主站委托调用和同步退出。后续部署保留 HTTPS 覆盖文件。回滚时恢复即应原地址并移除上述命令中的 `--env-file .env.https` 和 `-f deploy/compose.https.yaml` 重新启动，保留所有数据卷。
