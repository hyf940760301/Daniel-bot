/**
 * `dsh-observe` — the observability exporter for DeepSeek Harness: turns
 * the `session/event` stream into OTLP/HTTP traces + metrics and Langfuse
 * observations. Turn/step lifecycle spans, tool-call spans (duration,
 * status, derived retries), LLM generation spans with sanitized
 * prompt/completion, and per-model token and cost metrics; async batching,
 * a bounded durable offline buffer (storage-domain), retry with backoff,
 * and a pre-send sanitization layer. Off by default — `enabled: true` plus
 * at least one backend is an explicit opt-in.
 *
 * Function plugin — no default export (the Loader unwraps
 * `exports.default ?? exports`, and a stray default would discard
 * `name`/`inject`/`Config`/`apply`).
 * @module dsh-observe
 */
import type { Context } from '@deepseek-ai/cordis';
import { Config } from './config.js';
export declare const name = "observe";
/** The durable offline buffer needs the host's storage-domain facility. */
export declare const inject: string[];
export { Config, resolveConfig } from './config.js';
export type { ResolvedConfig, PricingRule, SanitizeConfig, BatchConfig, RetryConfig, OtlpConfig, LangfuseConfig } from './config.js';
export { VERSION } from './version.js';
export { REDACTED, sanitizeJson, sanitizeJsonText, sanitizeText, truncate } from './sanitize.js';
/** Service Definition — the public wire contract: span/metric/export records and the remote ObserveStatus interface. */
export type { SpanRecord, MetricRecord, ExportRecord, TokenCounts, SpanKind } from './model.js';
export type { ObserveStatus, ObserveSetEnabledResult } from './wire.js';
/**
 * Mount the exporter. The resolved config is validated first (fail loud);
 * with `enabled: false` the plugin registers nothing and stays inert.
 * @param ctx - the plugin context (host).
 * @param config - raw plugin config.
 * @returns resolution after the offline-buffer domain is open.
 */
export declare function apply(ctx: Context, config?: Config): Promise<void>;
//# sourceMappingURL=index.d.ts.map