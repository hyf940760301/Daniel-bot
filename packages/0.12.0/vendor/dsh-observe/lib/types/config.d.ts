/**
 * Config schema and resolution for `dsh-observe`. Every tunable is a
 * validated {@link Config} field changeable from cordis.yml; the resolution
 * step validates numeric bounds, endpoint shapes, and backend credential
 * presence so misconfiguration fails loud at mount — never silently skips
 * or half-enables a backend. The plugin is off unless `enabled: true` AND at
 * least one backend is configured: exporting observability data requires
 * explicit opt-in (privacy default: off).
 * @module dsh-observe/config
 */
import z from '@deepseek-ai/schemastery';
/** Whether capture of one span family is enabled. */
export interface CaptureConfig {
    /** Turn lifecycle spans (start/end/reason). */
    turns?: boolean;
    /** Step lifecycle spans, parented under their turn. */
    steps?: boolean;
    /** Tool-call spans with duration, status, and sanitized arguments/results. */
    tools?: boolean;
    /** LLM generation spans with sanitized prompt/completion and usage. */
    llm?: boolean;
}
/** Whether and how LLM prompt/completion bodies are captured. */
export interface LlmCaptureConfig {
    /**
     * Capture the sanitized request prompt (system prompt plus the session
     * surface as of the request). `false` records only sizes and counts.
     */
    prompt?: boolean;
    /** Capture the sanitized assistant completion. `false` records only sizes. */
    completion?: boolean;
    /**
     * Capture the sanitized reasoning (chain-of-thought) body as a separate
     * `gen_ai.completion.reasoning` value. Only effective while `completion` is
     * on — `completion: false` drops both bodies. Reasoning may quote user input
     * or model-visible context verbatim, so evaluate the compliance impact of
     * exporting it before leaving this on.
     */
    reasoning?: boolean;
}
/** Metadata capture switches; every one defaults to off except session identity. */
export interface MetadataCaptureConfig {
    /** Session id (always exported as the trace identity; disabling it removes it from attribute values). */
    sessionId?: boolean;
    /** Session working directory. Local path — off by default. */
    cwd?: boolean;
    /** Agent preset id the session was composed from, when known. */
    agentPreset?: boolean;
    /** Model and provider ids on step/llm/tool attributes. */
    model?: boolean;
}
/** Whether each metric family is exported. */
export interface MetricsCaptureConfig {
    /** Token counters per provider/model from `assistant/message` usage. */
    tokens?: boolean;
    /** Cost counter per provider/model when a {@link PricingRule} matches. */
    cost?: boolean;
    /** Context-pressure gauge from `ctx.tokenMeter` at step end (needs the service). */
    contextTokens?: boolean;
}
/**
 * One pricing rule. A metric is priced by the FIRST rule in list order whose
 * `model` (glob over the model id, e.g. `deepseek-chat`, `*`) and optional
 * `provider` (exact route id) match the usage's attribution. Prices are USD
 * per token. Cache fields are optional: an absent cache price charges cache
 * traffic at the corresponding input price.
 */
export interface PricingRule {
    /** Exact provider route id, or omitted to match every provider. */
    provider?: string;
    /** Glob pattern over the model id; `*` matches any model. */
    model: string;
    /** USD per uncached input token. */
    inputPerToken: number;
    /** USD per output token. */
    outputPerToken: number;
    /** USD per cache-read token; defaults to `inputPerToken` when absent. */
    cacheReadPerToken?: number;
    /** USD per cache-write token; defaults to `inputPerToken` when absent. */
    cacheWritePerToken?: number;
}
/** The shared sanitization policy applied before any record is queued or spooled. */
export interface SanitizeConfig {
    /** Master switch; when `false` only truncation applies (no redaction). */
    enabled?: boolean;
    /**
     * Key-name substrings (case-insensitive) whose values are replaced with
     * `[REDACTED]` wherever they appear: `key`, `token`, `secret`, `password`,
     * `authorization`, `credential`, `apiKey` are always included.
     */
    redactKeys?: string[];
    /**
     * Additional regular expressions applied to string values; every match is
     * replaced with `[REDACTED]`. Compiled once at mount; an invalid pattern
     * fails the mount loudly. Beware of unbounded patterns (ReDoS): they run
     * over every captured string.
     */
    redactPatterns?: string[];
    /** Prompt character budget (system prompt + surface projection). */
    truncatePromptChars?: number;
    /** Completion character budget. */
    truncateCompletionChars?: number;
    /** Tool argument character budget. */
    truncateToolInputChars?: number;
    /** Tool result character budget. */
    truncateToolOutputChars?: number;
    /** Cap on any single span attribute string value. */
    truncateAttributeChars?: number;
}
/** The shared batching policy for both backends. */
export interface BatchConfig {
    /** Flush once the in-memory queue holds this many records. */
    maxRecords?: number;
    /** Flush interval in milliseconds when the queue stays below `maxRecords`. */
    flushIntervalMs?: number;
    /** Bound on the in-memory queue; excess spills to the offline buffer. */
    maxQueueRecords?: number;
    /** Bound on the offline buffer in records; beyond it the oldest record is dropped. */
    maxBufferRecords?: number;
    /** How often the offline buffer is retried, in milliseconds. */
    bufferRetryIntervalMs?: number;
}
/** The shared retry policy for network exports. */
export interface RetryConfig {
    /** Attempts per batch, including the first try. */
    maxAttempts?: number;
    /** First backoff delay in milliseconds. */
    baseDelayMs?: number;
    /** Backoff multiplier per consecutive failure. */
    factor?: number;
    /** Upper bound on the computed delay in milliseconds. */
    maxDelayMs?: number;
}
/** OpenTelemetry OTLP/HTTP backend (traces + metrics, JSON encoding). */
export interface OtlpConfig {
    /** Base OTLP/HTTP endpoint, e.g. `http://localhost:4318`; `/v1/traces` and `/v1/metrics` are appended. */
    endpoint: string;
    /** `service.name` resource attribute; defaults to `deepseek-harness`. */
    serviceName?: string;
    /** `service.version` resource attribute, when set. */
    serviceVersion?: string;
    /** Extra headers merged into every export request. */
    headers?: Record<string, string>;
    /** Per-request timeout in milliseconds. */
    timeoutMs?: number;
}
/** Langfuse backend (LLM observability ingestion). */
export interface LangfuseConfig {
    /** Langfuse base URL; defaults to the Langfuse Cloud endpoint. */
    baseUrl?: string;
    /** Project public key. */
    publicKey: string;
    /** Project secret key. */
    secretKey: string;
    /** Release tag stamped onto traces. */
    release?: string;
    /** Trace-name template; `{session}` and `{turn}` interpolate per trace. */
    traceName?: string;
    /** Static tags stamped onto every trace. */
    tags?: string[];
    /** Per-request timeout in milliseconds. */
    timeoutMs?: number;
}
/** Optional Typert remote service exposing the runtime kill switch to settings pages. */
export interface RemoteConfig {
    /** Mount the `observe` Typert remote (`observe/status`, `observe/setEnabled`). */
    enabled?: boolean;
}
/** Raw plugin config — every field optional; {@link resolveConfig} supplies the defaults. */
export interface Config {
    /** Master switch. Off by default: nothing is exported unless explicitly enabled. */
    enabled?: boolean;
    /** OTLP backend; `null`/omitted disables it. */
    otlp?: OtlpConfig | null;
    /** Langfuse backend; `null`/omitted disables it. */
    langfuse?: LangfuseConfig | null;
    /** Span families to capture. */
    capture?: CaptureConfig;
    /** LLM prompt/completion capture policy. */
    llm?: LlmCaptureConfig;
    /** Metadata capture switches. */
    metadata?: MetadataCaptureConfig;
    /** Metric families to export. */
    metrics?: MetricsCaptureConfig;
    /** Pricing table for the cost metric; empty by default (no prices are hardcoded). */
    pricing?: PricingRule[];
    /** Pre-send sanitization policy. */
    sanitize?: SanitizeConfig;
    /** Batching policy (shared by both backends). */
    batch?: BatchConfig;
    /** Retry/backoff policy (shared by both backends). */
    retry?: RetryConfig;
    /** Optional Typert remote surface. */
    remote?: RemoteConfig;
}
/** Fully resolved capture policy. */
export interface ResolvedCapture {
    readonly turns: boolean;
    readonly steps: boolean;
    readonly tools: boolean;
    readonly llm: boolean;
}
/** Fully resolved LLM capture policy. */
export interface ResolvedLlmCapture {
    readonly prompt: boolean;
    readonly completion: boolean;
    readonly reasoning: boolean;
}
/** Fully resolved metadata policy. */
export interface ResolvedMetadata {
    readonly sessionId: boolean;
    readonly cwd: boolean;
    readonly agentPreset: boolean;
    readonly model: boolean;
}
/** Fully resolved metric policy. */
export interface ResolvedMetrics {
    readonly tokens: boolean;
    readonly cost: boolean;
    readonly contextTokens: boolean;
}
/** Fully resolved sanitization policy. */
export interface ResolvedSanitize {
    readonly enabled: boolean;
    readonly redactKeys: readonly string[];
    readonly redactPatterns: readonly RegExp[];
    readonly truncatePromptChars: number;
    readonly truncateCompletionChars: number;
    readonly truncateToolInputChars: number;
    readonly truncateToolOutputChars: number;
    readonly truncateAttributeChars: number;
}
/** Fully resolved batching policy. */
export interface ResolvedBatch {
    readonly maxRecords: number;
    readonly flushIntervalMs: number;
    readonly maxQueueRecords: number;
    readonly maxBufferRecords: number;
    readonly bufferRetryIntervalMs: number;
}
/** Fully resolved retry policy. */
export interface ResolvedRetry {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly factor: number;
    readonly maxDelayMs: number;
}
/** Fully resolved OTLP backend. */
export interface ResolvedOtlp {
    readonly endpoint: string;
    readonly serviceName: string;
    readonly serviceVersion: string | undefined;
    readonly headers: Readonly<Record<string, string>>;
    readonly timeoutMs: number;
}
/** Fully resolved Langfuse backend. */
export interface ResolvedLangfuse {
    readonly baseUrl: string;
    readonly publicKey: string;
    readonly secretKey: string;
    readonly release: string | undefined;
    /** Trace-name template; `{session}` and `{turn}` interpolate per trace. */
    readonly traceName: string;
    /** Static tags stamped onto every trace-create. */
    readonly tags: readonly string[];
    readonly timeoutMs: number;
}
/** The complete resolved config handed to the runtime. */
export interface ResolvedConfig {
    readonly enabled: boolean;
    readonly otlp: ResolvedOtlp | undefined;
    readonly langfuse: ResolvedLangfuse | undefined;
    readonly capture: ResolvedCapture;
    readonly llm: ResolvedLlmCapture;
    readonly metadata: ResolvedMetadata;
    readonly metrics: ResolvedMetrics;
    readonly pricing: readonly PricingRule[];
    readonly sanitize: ResolvedSanitize;
    readonly batch: ResolvedBatch;
    readonly retry: ResolvedRetry;
    readonly remote: boolean;
}
/** Schemastery schema: the loader validates and fills defaults before `apply`. */
export declare const Config: z<Config>;
/**
 * Validate an http(s) URL string and normalize it to a clean base (no query,
 * no fragment, no trailing slash).
 * @param name - config key, for the error message.
 * @param value - raw URL value.
 * @returns the normalized base URL.
 */
export declare function normalizeBaseUrl(name: string, value: string): string;
/**
 * Validate raw values and fill explicit defaults. Invalid enums, numeric
 * bounds, endpoints, or credentials throw here — misconfiguration fails loud
 * at mount even when the plugin is mounted without the Schemastery loader.
 * `enabled: true` with no backend also throws: an enabled exporter with
 * nowhere to send is a silent black hole, not a valid configuration.
 * @param config - raw (possibly partial) plugin config.
 * @returns the fully resolved config.
 */
export declare function resolveConfig(config?: Config): ResolvedConfig;
//# sourceMappingURL=config.d.ts.map