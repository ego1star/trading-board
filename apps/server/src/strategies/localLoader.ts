import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  BarData,
  StrategyAnalysisResult,
  StrategyMeta,
  StrategyParamSchema,
  StrategyParamValues,
} from '@trading-board/shared';
import type { StrategyExecutionContext, StrategyPlugin } from './types.js';
import { resolveParams } from './types.js';

interface LocalJsPluginModule {
  id: string;
  name: string;
  description?: string;
  category?: StrategyMeta['category'];
  author?: string;
  version?: string;
  overlay?: boolean;
  paramsSchema?: StrategyParamSchema[];
  analyze: (
    bars: BarData[],
    params: StrategyParamValues,
    ctx: StrategyExecutionContext,
  ) =>
    | Promise<Partial<StrategyAnalysisResult>>
    | Partial<StrategyAnalysisResult>;
}

export async function loadLocalJsStrategies(
  strategiesDir: string,
): Promise<StrategyPlugin[]> {
  const loaded: StrategyPlugin[] = [];

  let entries: string[] = [];
  try {
    entries = await fs.readdir(strategiesDir);
  } catch {
    return loaded;
  }

  const files = entries
    .filter((f) => (f.endsWith('.mjs') || f.endsWith('.js')) && !f.startsWith('_'))
    .sort();

  for (const file of files) {
    const absPath = path.join(strategiesDir, file);
    try {
      // 追加时间戳查询参数，支持真正热重载本地插件
      const fileUrl = `${pathToFileURL(absPath).href}?t=${Date.now()}`;
      const mod = (await import(fileUrl)) as { default?: LocalJsPluginModule };
      const def = mod.default;

      if (!def || typeof def.id !== 'string' || typeof def.analyze !== 'function') {
        console.warn(`[Strategies] Skip invalid local plugin: ${file}`);
        continue;
      }

      const id = def.id.startsWith('local:') ? def.id : `local:${def.id}`;
      const meta: StrategyMeta = {
        id,
        name: def.name || def.id,
        description: def.description || `本地热插拔插件 (${file})`,
        category: def.category ?? 'custom',
        kind: 'local_js',
        author: def.author ?? 'Local Plugin',
        version: def.version ?? '1.0.0',
        overlay: def.overlay !== false,
        removable: false,
        paramsSchema: Array.isArray(def.paramsSchema) ? def.paramsSchema : [],
      };

      loaded.push({
        meta,
        async analyze(bars, incomingParams, ctx) {
          const t0 = performance.now();
          const params = resolveParams(meta, incomingParams);
          const raw = await def.analyze(bars, params, ctx);
          return {
            strategyId: meta.id,
            strategyName: meta.name,
            computedAt: Date.now(),
            durationMs: Math.round((performance.now() - t0) * 100) / 100,
            lines: Array.isArray(raw.lines) ? raw.lines : [],
            zones: Array.isArray(raw.zones) ? raw.zones : [],
            markers: Array.isArray(raw.markers) ? raw.markers : [],
            plots: Array.isArray(raw.plots) ? raw.plots : [],
            summary: raw.summary,
            warnings: raw.warnings,
          };
        },
      });
    } catch (err) {
      console.warn(
        `[Strategies] Failed to load local plugin ${file}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  return loaded;
}
