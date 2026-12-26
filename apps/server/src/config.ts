import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 优先加载仓库根目录 .env，再加载当前工作目录 .env
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const alpacaApiKey = (process.env.ALPACA_API_KEY ?? '').trim();
const alpacaApiSecret = (process.env.ALPACA_API_SECRET ?? '').trim();
const alpacaFeedRaw = (process.env.ALPACA_DATA_FEED ?? 'iex').trim().toLowerCase();

export const config = {
  port: Number(process.env.PORT ?? 4100) || 4100,
  host: process.env.HOST ?? (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
  serveStatic: process.env.SERVE_STATIC !== 'false',
  alpacaApiKey,
  alpacaApiSecret,
  alpacaDataFeed: alpacaFeedRaw === 'sip' ? 'sip' : 'iex',
  useAlpaca: Boolean(alpacaApiKey && alpacaApiSecret),
} as const;
