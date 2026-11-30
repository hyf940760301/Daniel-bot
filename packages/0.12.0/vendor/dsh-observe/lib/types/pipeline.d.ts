/**
 * The per-backend delivery pipeline: an in-memory queue, periodic and
 * size-triggered flushes, retry with exponential backoff, and spill-over
 * into the durable offline buffer (both when the queue bound is hit and
 * when retries are exhausted). Spool draining runs on its own cycle.
 * @module dsh-observe/pipeline
 */
import type { ResolvedBatch, ResolvedRetry } from './config.js';
import type { BackendName, ExportRecord, MetricRecord } from './model.js';
import type { ObserveLogger, SpanSink } from './sinks.js';
import type { SpoolSurface } from './spool.js';
/** Everything one pipeline needs. */
export interface PipelineOptions {
    name: BackendName;
    sink: SpanSink;
    spool: SpoolSurface;
    batch: ResolvedBatch;
    retry: ResolvedRetry;
    logger: ObserveLogger;
    /** The runtime kill switch; when off, pushed records are dropped and counted. */
    isEnabled: () => boolean;
    /** Operational metric sink (OTLP aggregation). */
    onMetric: (metric: MetricRecord) => void;
}
/**
 * One backend's delivery pipeline. Push is synchronous (the session event
 * hot path); all network work happens on timers or in the background.
 */
export declare class Pipeline {
    private readonly options;
    private queue;
    private pending;
    private inFlight;
    private consecutiveFailures;
    private retryTimer;
    private disposed;
    /**
     * @param options - the pipeline options (copied, never mutated).
     */
    constructor(options: PipelineOptions);
    /** Records currently queued or awaiting retry. */
    get depth(): number;
    /** The backend this pipeline delivers to (`otlp` / `langfuse`). */
    get name(): BackendName;
    /**
     * Queue one record. A disabled runtime drops it (counted); a full queue
     * spills it straight into the durable buffer (bounded; oldest records
     * there are evicted first).
     * @param record - the owned, sanitized record.
     */
    push(record: ExportRecord): void;
    /** Start a flush immediately when no flush is already running or scheduled. */
    kick(): void;
    /** The periodic flush entry point. */
    tick(): Promise<void>;
    /** One flush attempt: pending retry batch first, otherwise the queue head. */
    private flushOnce;
    /** Schedule the backoff retry for the pending batch. */
    private scheduleRetry;
    /**
     * Try the oldest buffered batches once. Batches that fail stay in the
     * buffer for the next cycle; success deletes them.
     */
    drainSpool(): Promise<void>;
    /**
     * Final flush on unload: one best-effort export of everything queued;
     * whatever fails goes to the durable buffer for the next process run.
     */
    dispose(): Promise<void>;
}
//# sourceMappingURL=pipeline.d.ts.map