import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 无论是 src/ 运行还是 dist/ 运行，仓库根目录均在向上 3 级
export const REPO_ROOT = path.resolve(__dirname, '../../..');

// 优先加载仓库根目录 .env，再加载当前工作目录 .env
dotenv.config({ path: path.join(REPO_ROOT, '.env') });
dotenv.config();

function resolveRepoPath(envVal: string | undefined, fallbackRelative: string): string {
  const raw = (envVal ?? '').trim();
  if (!raw) return path.join(REPO_ROOT, fallbackRelative);
  return path.isAbsolute(raw) ? raw : path.resolve(REPO_ROOT, raw);
}

function parseCsvEnv(envVal: string | undefined): string[] {
  return (envVal ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const alpacaApiKey = (process.env.ALPACA_API_KEY ?? '').trim();
const alpacaApiSecret = (process.env.ALPACA_API_SECRET ?? '').trim();
const alpacaFeedRaw = (process.env.ALPACA_DATA_FEED ?? 'iex').trim().toLowerCase();
const corsOrigins = parseCsvEnv(process.env.CORS_ORIGIN);
const bridgeAllowedHosts = parseCsvEnv(process.env.BRIDGE_ALLOWED_HOSTS).map((h) =>
  h.toLowerCase(),
);

const BLOCKED_BRIDGE_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
  '[fd00:ec2::254]',
  'fd00:ec2::254',
]);

export function validateBridgeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('请输入合法的 HTTP/HTTPS 接口地址');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http:// 或 https:// 协议');
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_BRIDGE_HOSTS.has(host)) {
    throw new Error(`禁止访问受保护的元数据地址: ${host}`);
  }

  if (bridgeAllowedHosts.length > 0 && !bridgeAllowedHosts.includes(host)) {
    throw new Error(`策略桥主机 ${host} 不在 BRIDGE_ALLOWED_HOSTS 白名单中`);
  }

  return parsed;
}

export const config = {
  repoRoot: REPO_ROOT,
  port: Number(process.env.PORT ?? 4100) || 4100,
  host: process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
  serveStatic: process.env.SERVE_STATIC !== 'false',
  strategiesDir: resolveRepoPath(process.env.STRATEGIES_DIR, 'strategies'),
  dataDir: resolveRepoPath(process.env.DATA_DIR, 'data'),
  corsOrigin: corsOrigins.length > 0 ? corsOrigins : true,
  bridgeAllowedHosts,
  alpacaApiKey,
  alpacaApiSecret,
  alpacaDataFeed: alpacaFeedRaw === 'sip' ? 'sip' : 'iex',
  useAlpaca: Boolean(alpacaApiKey && alpacaApiSecret),
} as const;
