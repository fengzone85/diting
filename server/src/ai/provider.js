// provider.js —— 模型适配层（OpenAI 兼容协议）
//
// V1 只实现一套适配，但通过 base_url 可指向任意 OpenAI 兼容端点：
//   - OpenAI 官方：https://api.openai.com/v1
//   - DeepSeek：   https://api.deepseek.com
//   - 通义千问：    https://dashscope.aliyuncs.com/compatible-mode/v1
//   - Moonshot：    https://api.moonshot.cn/v1
//   - 本地 Ollama：  http://localhost:11434/v1
//   - 本地 vLLM/LM Studio：相应 /v1 端点
// 这样「一家实现」反而覆盖最广，后续如需原生 Claude/Gemini 协议再在此文件加分支。
//
// 错误模型：所有失败统一抛 AiError，带 retryable 标志。
//   - 网络/超时/5xx/429 → retryable=true（调用方可重试）
//   - 401/403/400（请求格式错） → retryable=false（重试无意义）
// report.js / schedule.js 据此决定是否走降级路径。

const https = require('https');
const http = require('http');
const dns = require('dns');
const net = require('net');
const { URL } = require('url');
const { SYSTEM_PROMPT, buildUserMessage } = require('./prompt');
const { normalizeIpLiteral } = require('../util');

// ── SSRF 防护：base_url 云元数据地址黑名单 ──────────────────────────────────────
// 管理员可配置 base_url，若被恶意指向云 IMDS（169.254.169.254 等），服务端会向
// 内部服务发起带 api_key 的请求并读回响应——可升级为云账号凭证泄露。
// 此处只拦截云元数据专用地址，保留 RFC 1918 全段（10/172.16/192.168）与 localhost，
// 以支持本地 Ollama / 内网 vLLM 等合法场景。
const IMDS_BLOCKED = new Set([
  '169.254.169.254',                                // AWS / GCP / Azure / 腾讯云 IMDS
  '100.100.100.200',                                // 阿里云元数据
]);

function isDangerousIP(ip) {
  // P1-3：先归一化——URL 字面量可能是 [::ffff:169.254.169.254]/[::ffff:a9fe:a9fe]
  // 带括号/十六进制形，DNS 结果可能是 ::ffff:a9fe:a9fe；不归一化前缀匹配全部落空。
  const norm = normalizeIpLiteral(ip);
  if (!norm || net.isIP(norm) === 0) return true;
  // 精确匹配已知云元数据地址
  if (IMDS_BLOCKED.has(norm)) return true;
  // IPv4 link-local 全段拦截（169.254.0.0/16），含所有云厂商的 IMDS
  if (norm.startsWith('169.254.')) return true;
  // 非路由地址
  if (norm === '0.0.0.0') return true;
  // IPv6 link-local（fe80::/10）
  if (norm.startsWith('fe80:')) return true;
  // RFC 1918 全段放行：10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
  // localhost（127.0.0.0/8, ::1）放行
  return false;
}

async function checkBaseUrl(urlStr) {
  let urlObj;
  try { urlObj = new URL(urlStr); }
  catch { throw new AiError('无效的 base_url：' + urlStr, { retryable: false }); }
  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    throw new AiError('base_url 仅支持 http/https', { retryable: false });
  }

  const hostname = urlObj.hostname;

  // 纯 IP 字面量（含 IPv6）直接校验，不走 DNS
  if (/^[\d.]+$/.test(hostname) || hostname.includes(':')) {
    if (isDangerousIP(hostname)) {
      throw new AiError('禁止访问云元数据地址：' + hostname, { retryable: false });
    }
    // IP 字面量无需二次解析，返回 null 让 httpRequest 走默认 DNS
    return null;
  }

  // 系统 lookup 同时覆盖 DNS 与 hosts；全部候选地址校验后再钉住首个 IPv4（或 IPv6）。
  // 解析失败/空结果必须 fail-closed，禁止回退到 httpRequest 的未校验二次解析。
  try {
    const addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true });
    if (!Array.isArray(addresses) || addresses.length === 0) {
      throw new AiError(`base_url 域名解析结果为空：${hostname}`, { retryable: false });
    }
    for (const { address } of addresses) {
      if (isDangerousIP(address)) {
        throw new AiError(`禁止访问云元数据地址：${hostname} → ${address}`, { retryable: false });
      }
    }
    const selected = addresses.find((a) => a.family === 4) || addresses[0];
    return { ip: selected.address, family: selected.family };
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(`base_url 域名解析失败：${hostname}`, { retryable: false });
  }
}

class AiError extends Error {
  constructor(message, { retryable = false, status = 0 } = {}) {
    super(message);
    this.name = 'AiError';
    this.retryable = retryable;
    this.status = status;
  }
}

// 调用模型。返回 { text, usage, model }。
//   config: db.getAiConfig() 的返回值
//   summary: summarizer.summarize() 的返回值
// API Key 解析：AI_KEY_FROM_ENV=1 时只从环境变量读（密钥不落库，降低 DB 泄露面）。
function resolveApiKey(config) {
  if (process.env.AI_KEY_FROM_ENV === '1') return String(process.env.AI_API_KEY || '');
  return (config && config.api_key) || '';
}

// opts.systemPrompt / opts.userMessage：单节点分析等场景可换成专用提示词（默认走日报提示词）。
async function analyze(config, summary, opts) {
  const apiKey = resolveApiKey(config);
  if (!apiKey) {
    const hint = process.env.AI_KEY_FROM_ENV === '1' ? '（已启用 AI_KEY_FROM_ENV，请设置 AI_API_KEY 环境变量）' : '';
    throw new AiError('未配置 API Key' + hint, { retryable: false });
  }
  if (!config.model) {
    throw new AiError('未配置模型名称', { retryable: false });
  }

  const baseUrl = (config.base_url || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const endpoint = baseUrl + '/chat/completions';

  // SSRF 防护：校验 base_url 指向的不是云元数据地址，同时获取已解析的 IP（防 DNS rebinding）
  const resolved = await checkBaseUrl(baseUrl);

  // 单节点分析会传入专用提示词；日报走默认提示词
  const systemPrompt = (opts && opts.systemPrompt) || SYSTEM_PROMPT;
  const userMsg = (opts && opts.userMessage) || buildUserMessage(summary);

  const body = JSON.stringify({
    model: config.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMsg }
    ],
    temperature: 0.3,    // 低温度：分析报告倾向稳定、可复现
    response_format: { type: 'json_object' } // 强制 JSON 输出（兼容端点支持时生效，不支持则忽略）
  });

  const result = await httpRequest(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'Content-Length': Buffer.byteLength(body) // 显式声明，避免非标代理 411
    },
    body,
    // 超时 3 分钟：推理模型（deepseek-r*/v4 系列等）先生成 reasoning_content 再输出，
    // 非流式请求在生成完毕前不返回任何字节，socket 空闲超时极易误伤。
    // 实测 62 节点摘要（~20k tokens）思考+生成约 45s，30s 必超时。日报非实时，放宽以保成功。
    timeoutMs: 180000,
    resolvedIp: resolved ? resolved.ip : null,
    resolvedFamily: resolved ? resolved.family : null
  });

  // 解析 OpenAI 兼容响应结构
  let data;
  try { data = JSON.parse(result.body); }
  catch {
    throw new AiError('响应不是合法 JSON：' + result.body.slice(0, 200), { retryable: false, status: result.status });
  }

  if (data.error) {
    // API 层错误（如 invalid_api_key、model_not_found、rate_limit_exceeded）
    const msg = data.error.message || JSON.stringify(data.error);
    const status = result.status || 0;
    const retryable = status === 429 || (status >= 500 && status < 600);
    throw new AiError(msg, { retryable, status });
  }

  const text = data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content : '';
  if (!text) {
    throw new AiError('响应缺少 choices[0].message.content', { retryable: false, status: result.status });
  }

  return {
    text,
    usage: data.usage || null,
    model: data.model || config.model
  };
}

// 底层 HTTP 请求（原生 http/https，避免引入额外依赖，与 alerts.js 的 Telegram 请求风格一致）。
// resolvedIp/resolvedFamily：已校验的 IP，用于绑定连接目标（防 DNS rebinding TOCTOU）。
function httpRequest(urlStr, { method, headers, body, timeoutMs, resolvedIp, resolvedFamily }) {
  return new Promise((resolve, reject) => {
    let urlObj;
    try { urlObj = new URL(urlStr); }
    catch { return reject(new AiError('无效的 base_url：' + urlStr, { retryable: false })); }

    const lib = urlObj.protocol === 'https:' ? https : http;
    const MAX_BYTES = 2 * 1024 * 1024; // 响应上限 2MB，防异常端点撑爆内存
    let received = 0;

    // 构造请求选项：若有已校验的 IP，用 lookup 绑定，跳过二次 DNS 解析
    // 注：必须显式关闭 autoSelectFamily（Node v20 默认开启 Happy Eyeballs），
    // 否则它会干扰下方自定义 lookup，使实际连接 IP 变为 undefined 并抛
    // ERR_INVALID_IP_ADDRESS。关闭后自定义 lookup 绑定的已校验 IP 才能生效。
    const reqOpts = { method, headers, autoSelectFamily: false };
    if (resolvedIp) {
      reqOpts.lookup = (_hostname, _opts, cb) => cb(null, resolvedIp, resolvedFamily || 4);
      // SNI / TLS Server Name Indication 需要原始 hostname（Node.js 用 urlObj.hostname 自动处理）
    }

    const req = lib.request(urlObj, reqOpts, (res) => {
      let chunks = '';
      res.on('data', (c) => {
        received += c.length;
        if (received > MAX_BYTES) {
          req.destroy();
          return reject(new AiError('响应超过 2MB 上限', { retryable: false, status: res.statusCode }));
        }
        chunks += c;
      });
      res.on('end', () => {
        // 4xx/5xx 仍尝试返回 body 供上层从 data.error 解析；若非 JSON 再抛错
        resolve({ status: res.statusCode || 0, body: chunks });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new AiError('请求超时', { retryable: true }));
    });
    req.on('error', (e) => {
      // 网络层错误（DNS/连接中断/RESET）一律可重试
      reject(new AiError('网络错误：' + e.message, { retryable: true }));
    });

    req.setTimeout(timeoutMs);
    req.write(body);
    req.end();
  });
}

// 把模型的 JSON 文本解析为结构化对象，容错处理（去 markdown 围栏、截取首个 JSON 对象）。
function parseAnalysis(text) {
  if (!text) return null;
  let t = String(text).trim();
  // 去掉可能的 ```json ... ``` 围栏（即便要求了不输出，模型偶尔还是会加）
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  // 截取首个 { 到末尾 }（容错模型在 JSON 前后加了废话）
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) t = t.slice(start, end + 1);
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

module.exports = { analyze, parseAnalysis, checkBaseUrl, resolveApiKey, AiError, _internal: { httpRequest, isDangerousIP } };
