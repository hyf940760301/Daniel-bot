/**
 * The session/event collector: turns the durable session log stream into
 * closed span records and metric samples. Spans open at their boundary
 * events and close at their counterpart events (turn/start → turn/end,
 * step/start → step/end, tool/call → tool/result, request/header →
 * assistant/message); a missing closer (crash, disposal) closes the span
 * with an error status at the latest observed event time. Everything
 * exported is reconstructable from the session log alone — the collector
 * invents no model-visible content, and prompt/completion bodies come from
 * the session surface and the logged header (call config and tools). The
 * system prompt is surface node 0, a `system/message` event (host 0.1.5).
 * @module dsh-observe/collector
 */
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session';
import type { ResolvedConfig } from './config.js';
import type { MetricRecord, SpanRecord } from './model.js';
import type { ObserveLogger } from './sinks.js';
/**
 * The structural surface of the optional `ctx.tokenMeter` service. Only the
 * fields dsh-observe reads are declared; the service is optional, so a host
 * without it simply skips the context-token gauge.
 */
export interface TokenMeterService {
    measure(session: Session): {
        totalTokens: number;
        baseline?: {
            kind?: string;
        };
    };
}
/**
 * The event → span/metric collector. State lives in a WeakMap keyed by the
 * live Session, so sessions the plugin stops seeing are garbage-collected.
 */
export declare class Collector {
    private readonly config;
    private readonly tokenMeter;
    private readonly onSpan;
    private readonly onMetric;
    private readonly logger;
    private readonly states;
    /**
     * @param config - the resolved plugin config.
     * @param tokenMeter - lazy lookup of the optional token meter service.
     * @param onSpan - span sink (both pipelines).
     * @param onMetric - metric sink (OTLP aggregation).
     * @param logger - the plugin logger.
     */
    constructor(config: ResolvedConfig, tokenMeter: () => TokenMeterService | undefined, onSpan: (span: SpanRecord) => void, onMetric: (metric: MetricRecord) => void, logger: ObserveLogger);
    /**
     * Fold one appended session event.
     * @param session - the session the event belongs to.
     * @param event - the appended event.
     */
    handleEvent(session: Session, event: SessionEvent): void;
    /**
     * Fold one legacy `assistant/chunk` event. The type is absent from the
     * 0.1.3+ SessionEventMap (streams are embedded in `assistant/message` and
     * `assistant/attempt`), so the read is structural and only the 0.1.2-rc.1
     * runtime line ever reaches it.
     * @param state - the session state.
     * @param event - the appended event.
     */
    private legacyChunk;
    /**
     * Close every open span for a session leaving the store.
     * @param session - the disposed session.
     */
    handleSessionDisposed(session: Session): void;
    private stateOf;
    private turnStart;
    private stepStart;
    private assistantMessage;
    private toolCall;
    private toolResult;
    private stepEnd;
    private turnEnd;
    /** Close one step: dangling LLM span, dangling tool spans, the step span, and the context gauge. */
    private closeStep;
    /** The context-pressure gauge from the optional token meter (contained). */
    private emitContextGauge;
    /** Token and cost counters for one LLM call. */
    private emitUsageMetrics;
    /**
     * The sanitized prompt snapshot: the current session surface, whose node 0
     * is the rendered system prompt (`system/message`, host 0.1.5), plus the
     * legacy logged `header.system` when a 0.1.2-rc.1 runtime still stamps it.
     */
    private capturePrompt;
    /** The current provider/model attribution: request context first, then the logged header. */
    private modelOf;
    /** Common span attributes (sanitized and budgeted). */
    private baseAttributes;
    /** Sanitize and bound one attribute string. */
    private attr;
}
//# sourceMappingURL=collector.d.ts.map