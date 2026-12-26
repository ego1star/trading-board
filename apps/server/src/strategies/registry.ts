import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BarData,
  ImportBridgeRequest,
  ImportPineRequest,
  StrategyAnalysisResult,
  StrategyMeta,
  StrategyParamValues,
} from '@trading-board/shared';
import { chanlunPlugin } from './builtins/chanlun.js';
import { smcPlugin } from './builtins/smc.js';
import { runHttpBridgeStrategy } from './httpBridge.js';
import { loadLocalJsStrategies } from './localLoader.js';
import { runPineScript } from './pineRunner.js';
import type { StrategyExecutionContext, StrategyPlugin } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 无论是 src/ 运行还是 dist/ 运行，仓库根目录均在向上 4 级
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const LOCAL_STRATEGIES_DIR =
  process.env.STRATEGIES_DIR || path.join(REPO_ROOT, 'strategies');
const DATA_DIR = process.env.DATA_DIR || path.join(REPO_ROOT, 'data');
const CUSTOM_STORE_FILE = path.join(DATA_DIR, 'custom-strategies.json');

interface PersistedCustomStrategy {
  id: string;
  name: string;
  description: string;
  category: StrategyMeta['category'];
  kind: 'pine' | 'http_bridge';
  sourceCode?: string;
  endpointUrl?: string;
  createdAt: number;
}

export class StrategyRegistry {
  private builtins: StrategyPlugin[] = [chanlunPlugin, smcPlugin];
  private localPlugins: StrategyPlugin[] = [];
  private customPlugins = new Map<string, StrategyPlugin>();
  private persistedCustom: PersistedCustomStrategy[] = [];

  async init(): Promise<void> {
    await this.reloadLocalPlugins();
    await this.loadCustomStore();
  }

  async reloadLocalPlugins(): Promise<number> {
    this.localPlugins = await loadLocalJsStrategies(LOCAL_STRATEGIES_DIR);
    return this.localPlugins.length;
  }

  private async loadCustomStore(): Promise<void> {
    try {
      const raw = await fs.readFile(CUSTOM_STORE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as PersistedCustomStrategy[];
      if (Array.isArray(parsed)) {
        this.persistedCustom = parsed;
        this.rebuildCustomPlugins();
      }
    } catch {
      this.persistedCustom = [];
    }
  }

  private async saveCustomStore(): Promise<void> {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(
      CUSTOM_STORE_FILE,
      JSON.stringify(this.persistedCustom, null, 2),
      'utf-8',
    );
  }

  private rebuildCustomPlugins(): void {
    this.customPlugins.clear();
    for (const item of this.persistedCustom) {
      if (item.kind === 'pine' && item.sourceCode) {
        const meta: StrategyMeta = {
          id: item.id,
          name: item.name,
          description: item.description,
          category: item.category,
          kind: 'pine',
          author: 'Pine Script',
          version: 'Pine v5/v6',
          overlay: true,
          removable: true,
          paramsSchema: [],
          sourceCode: item.sourceCode,
        };
        this.customPlugins.set(item.id, {
          meta,
          analyze: (bars, _params, ctx) =>
            runPineScript(meta.id, meta.name, item.sourceCode!, bars, ctx),
        });
      } else if (item.kind === 'http_bridge' && item.endpointUrl) {
        const meta: StrategyMeta = {
          id: item.id,
          name: item.name,
          description: item.description,
          category: item.category,
          kind: 'http_bridge',
          author: 'External Bridge',
          version: 'HTTP JSON',
          overlay: true,
          removable: true,
          paramsSchema: [],
          endpointUrl: item.endpointUrl,
        };
        this.customPlugins.set(item.id, {
          meta,
          analyze: (bars, params, ctx) =>
            runHttpBridgeStrategy(
              meta.id,
              meta.name,
              item.endpointUrl!,
              bars,
              params,
              ctx,
            ),
        });
      }
    }
  }

  listMetas(): StrategyMeta[] {
    return [
      ...this.builtins.map((p) => p.meta),
      ...this.localPlugins.map((p) => p.meta),
      ...Array.from(this.customPlugins.values()).map((p) => p.meta),
    ];
  }

  private getPlugin(id: string): StrategyPlugin | undefined {
    return (
      this.builtins.find((p) => p.meta.id === id) ??
      this.localPlugins.find((p) => p.meta.id === id) ??
      this.customPlugins.get(id)
    );
  }

  async importPine(req: ImportPineRequest): Promise<StrategyMeta> {
    const name = req.name.trim();
    const sourceCode = req.sourceCode.trim();
    if (!name) throw new Error('策略名称不能为空');
    if (!sourceCode) throw new Error('Pine Script 代码不能为空');

    // 用极小合成样本快速校验 Pine Script 语法能否被 PineTS 编译通过
    const now = Date.now();
    const sampleBars: BarData[] = Array.from({ length: 40 }, (_, i) => {
      const base = 100 + Math.sin(i / 4) * 5 + i * 0.1;
      return {
        timestamp: now - (40 - i) * 60_000,
        open: base - 0.3,
        high: base + 1,
        low: base - 1,
        close: base + 0.3,
        volume: 1000,
      };
    });
    await runPineScript('validate', name, sourceCode, sampleBars, {
      market: 'crypto',
      symbol: 'BTC-USDT',
      interval: '15m',
    });

    const id = `pine:${crypto.randomBytes(4).toString('hex')}`;
    this.persistedCustom.push({
      id,
      name,
      description: req.description?.trim() || '用户导入的 Pine Script 指标/策略',
      category: 'indicator',
      kind: 'pine',
      sourceCode,
      createdAt: Date.now(),
    });
    this.rebuildCustomPlugins();
    await this.saveCustomStore();

    return this.customPlugins.get(id)!.meta;
  }

  async importBridge(req: ImportBridgeRequest): Promise<StrategyMeta> {
    const name = req.name.trim();
    const endpointUrl = req.endpointUrl.trim();
    if (!name) throw new Error('策略名称不能为空');
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(endpointUrl);
    } catch {
      throw new Error('请输入合法的 HTTP/HTTPS 接口地址');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('仅支持 http:// 或 https:// 协议');
    }

    const id = `bridge:${crypto.randomBytes(4).toString('hex')}`;
    this.persistedCustom.push({
      id,
      name,
      description:
        req.description?.trim() ||
        `外部 Python/HTTP 开源策略桥 (${parsedUrl.host}${parsedUrl.pathname})`,
      category: req.category ?? 'custom',
      kind: 'http_bridge',
      endpointUrl,
      createdAt: Date.now(),
    });
    this.rebuildCustomPlugins();
    await this.saveCustomStore();

    return this.customPlugins.get(id)!.meta;
  }

  async deleteCustom(id: string): Promise<boolean> {
    const before = this.persistedCustom.length;
    this.persistedCustom = this.persistedCustom.filter((item) => item.id !== id);
    if (this.persistedCustom.length === before) return false;
    this.rebuildCustomPlugins();
    await this.saveCustomStore();
    return true;
  }

  async runBatch(
    bars: BarData[],
    items: Array<{ id: string; params?: StrategyParamValues }>,
    ctx: StrategyExecutionContext,
  ): Promise<StrategyAnalysisResult[]> {
    // 限制单次计算最多取最近 800 根 K 线，确保任意策略都在毫秒级完成
    const safeBars = bars.length > 800 ? bars.slice(-800) : bars;

    const settled = await Promise.all(
      items.map(async (item): Promise<StrategyAnalysisResult> => {
        const plugin = this.getPlugin(item.id);
        if (!plugin) {
          return {
            strategyId: item.id,
            strategyName: item.id,
            computedAt: Date.now(),
            durationMs: 0,
            lines: [],
            zones: [],
            markers: [],
            plots: [],
            error: `未找到策略插件: ${item.id}`,
          };
        }

        try {
          return await plugin.analyze(safeBars, item.params ?? {}, ctx);
        } catch (err) {
          return {
            strategyId: plugin.meta.id,
            strategyName: plugin.meta.name,
            computedAt: Date.now(),
            durationMs: 0,
            lines: [],
            zones: [],
            markers: [],
            plots: [],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );

    return settled;
  }
}
