'use strict';
// 受控端安装用的服务端 CA（私有 CA 场景）。
//
// 服务端 HTTPS 由本地 CA 签发时，跨机受控端必须信任该 CA，否则 Go agent 会在
// TLS 握手阶段失败（x509: certificate signed by unknown authority），服务端甚至
// 看不到任何请求。安装命令通过 /api/ca.pem 下载 CA，并用命令内附带的 SHA-256
// 指纹校验（首次引导不做 TLS 验证，指纹由管理员在已认证后台复制，防中间人）。
const fs = require('fs');
const crypto = require('crypto');

// 每次调用都读 env，便于测试与容器覆盖；默认取 diting.sh 生成的本地 CA。
function caFilePath() {
  return process.env.AGENT_CA_FILE
    || '/etc/diting/tls/ca.pem';
}

function getAgentCa() {
  let pem;
  try {
    pem = fs.readFileSync(caFilePath(), 'utf8');
  } catch {
    return null;
  }
  if (!/-----BEGIN CERTIFICATE-----/.test(pem)) return null;
  const sha256 = crypto.createHash('sha256').update(pem).digest('hex');
  return { pem, sha256 };
}

module.exports = { getAgentCa, caFilePath };
