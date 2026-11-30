/**
 * Export sinks: the OTLP/HTTP backend (traces + metrics, JSON encoding)
 * and the Langfuse ingestion backend. Sinks receive only owned, sanitized
 * {@link ExportRecord}s and translate them to wire payloads; they own no
 * harness state.
 * @module dsh-observe/sinks
 */
import type { Logger } from '@deepseek-ai/cordis';
import type { ResolvedLangfuse, ResolvedOtlp } from './config.js';
import type { ExportRecord, MetricRecord } from './model.js';
/** The observable logging surface consumed by sinks, pipelines, and the collector. */
export type ObserveLogger = Pick<Logger, 'info' | 'warn' | 'error'>;
/** One span sink: consumes span records and delivers them to its backend. */
export interface SpanSink {
    readonly name: 'otlp' | 'langfuse';
    exportSpans(records: readonly ExportRecord[]): Promise<void>;
}
/**
 * The OTLP/HTTP backend. Spans POST to `{endpoint}/v1/traces`; metrics are
 * aggregated here into cumulative counters (and last-write-wins gauges) and
 * POSTed to `{endpoint}/v1/metrics` by a periodic flush. Cumulative
 * counters make a lost metric flush self-healing — the next flush carries
 * the totals — which is why metrics intentionally bypass the retry/spool
 * pipeline that protects spans.
 */
export declare class OtlpSink implements SpanSink {
    private readonly config;
    private readonly logger;
    readonly name: "otlp";
    private readonly counters;
    private readonly gauges;
    private metricsDirty;
    /**
     * @param config - the resolved OTLP backend config.
     * @param logger - the plugin logger.
     */
    constructor(config: ResolvedOtlp, logger: ObserveLogger);
    /**
     * Fold one metric sample into the aggregation state. Counters accumulate
     * deltas from the first-seen timestamp; gauges replace per key.
     * @param metric - the sample.
     */
    recordMetric(metric: MetricRecord): void;
    /**
     * Send the aggregated metrics if anything changed since the last flush.
     * A failed flush re-flags the state through the failure counter, so the
     * next cycle retries with the cumulative totals.
     * @returns resolution after the POST (or immediately when clean).
     */
    flushMetrics(): Promise<void>;
    exportSpans(records: readonly ExportRecord[]): Promise<void>;
    /** The OTel resource (service identity). */
    private resource;
    /** The instrumentation scope. */
    private scope;
}
/**
 * The Langfuse backend. Each export batch is one ingestion POST; the trace
 * each observation belongs to is created (once per trace id, remembered
 * after a successful POST) inside the same batch, so a batch is always
 * self-contained and retries stay idempotent — Langfuse upserts on event
 * ids.
 */
export declare class LangfuseSink implements SpanSink {
    private readonly config;
    private readonly logger;
    readonly name: "langfuse";
    private readonly seenTraces;
    /**
     * @param config - the resolved Langfuse backend config.
     * @param logger - the plugin logger.
     */
    constructor(config: ResolvedLangfuse, logger: ObserveLogger);
    exportSpans(records: readonly ExportRecord[]): Promise<void>;
    /** The `trace-create` event for one turn span. */
    private traceEvent;
    /** The observation event for one span (span-create or generation-create). */
    private observationEvent;
    /** The `generation-create` event for one LLM span. */
    private generationEvent;
    /** POST one ingestion batch with Basic auth. */
    private post;
}
//# sourceMappingURL=sinks.d.ts.map