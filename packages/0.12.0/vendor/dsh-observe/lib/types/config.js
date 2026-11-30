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
/** Schemastery schema: the loader validates and fills defaults before `apply`. */
export const Config = z.object({
    enabled: z.boolean().default(false),
    otlp: z.union([z.object({
            endpoint: z.string().required(),
            serviceName: z.string().default('deepseek-harness'),
            serviceVersion: z.string(),
            headers: z.dict(z.string()).default({}),
            timeoutMs: z.number().default(10_000),
        }), z.const(null)]).default(null),
    langfuse: z.union([z.object({
            baseUrl: z.string().default('https://cloud.langfuse.com'),
            publicKey: z.string().required(),
            secretKey: z.string().required(),
            release: z.string(),
            traceName: z.string().default('session {session} turn {turn}'),
            tags: z.array(z.string()).default([]),
            timeoutMs: z.number().default(10_000),
        }), z.const(null)]).default(null),
    capture: z.object({
        turns: z.boolean().default(true),
        steps: z.boolean().default(true),
        tools: z.boolean().default(true),
        llm: z.boolean().default(true),
    }).default({ turns: true, steps: true, tools: true, llm: true }),
    llm: z.object({
        prompt: z.boolean().default(true),
        completion: z.boolean().default(true),
        reasoning: z.boolean().default(true),
    }).default({ prompt: true, completion: true, reasoning: true }),
    metadata: z.object({
        sessionId: z.boolean().default(true),
        cwd: z.boolean().default(false),
        agentPreset: z.boolean().default(true),
        model: z.boolean().default(true),
    }).default({ sessionId: true, cwd: false, agentPreset: true, model: true }),
    metrics: z.object({
        tokens: z.boolean().default(true),
        cost: z.boolean().default(true),
        contextTokens: z.boolean().default(true),
    }).default({ tokens: true, cost: true, contextTokens: true }),
    pricing: z.array(z.object({
        provider: z.string(),
        model: z.string().required(),
        inputPerToken: z.number().required(),
        outputPerToken: z.number().required(),
        cacheReadPerToken: z.number(),
        cacheWritePerToken: z.number(),
    })).default([]),
    sanitize: z.object({
        enabled: z.boolean().default(true),
        redactKeys: z.array(z.string()).default([]),
        redactPatterns: z.array(z.string()).default([]),
        truncatePromptChars: z.number().default(4_000),
        truncateCompletionChars: z.number().default(4_000),
        truncateToolInputChars: z.number().default(2_000),
        truncateToolOutputChars: z.number().default(2_000),
        truncateAttributeChars: z.number().default(512),
    }).default({
        enabled: true,
        redactKeys: [],
        redactPatterns: [],
        truncatePromptChars: 4_000,
        truncateCompletionChars: 4_000,
        truncateToolInputChars: 2_000,
        truncateToolOutputChars: 2_000,
        truncateAttributeChars: 512,
    }),
    batch: z.object({
        maxRecords: z.number().default(256),
        flushIntervalMs: z.number().default(5_000),
        maxQueueRecords: z.number().default(2_000),
        maxBufferRecords: z.number().default(10_000),
        bufferRetryIntervalMs: z.number().default(30_000),
    }).default({
        maxRecords: 256,
        flushIntervalMs: 5_000,
        maxQueueRecords: 2_000,
        maxBufferRecords: 10_000,
        bufferRetryIntervalMs: 30_000,
    }),
    retry: z.object({
        maxAttempts: z.number().default(5),
        baseDelayMs: z.number().default(1_000),
        factor: z.number().default(2),
        maxDelayMs: z.number().default(60_000),
    }).default({ maxAttempts: 5, baseDelayMs: 1_000, factor: 2, maxDelayMs: 60_000 }),
    remote: z.object({
        enabled: z.boolean().default(false),
    }).default({ enabled: false }),
});
/** The redaction key substrings always applied, even with an empty `redactKeys`. */
const ALWAYS_REDACT_KEYS = ['key', 'token', 'secret', 'password', 'authorization', 'credential'];
/** Built-in secret patterns applied before the configured `redactPatterns`. */
const BUILTIN_REDACT_PATTERNS = [
    /\bsk-[A-Za-z0-9]{16,}\b/u,
    /\bghp_[A-Za-z0-9]{20,}\b/u,
    /\bgho_[A-Za-z0-9]{20,}\b/u,
    /\bAKIA[0-9A-Z]{16}\b/u,
    /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/u,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[A-Za-z0-9+/=\s]*-----END [A-Z ]*PRIVATE KEY-----/u,
];
/** Throw unless `value` is a non-negative safe integer. */
function assertNonNegativeInt(name, value) {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new TypeError(`${name} must be a non-negative safe integer, got ${String(value)}`);
    }
}
/** Throw unless `value` is a positive safe integer. */
function assertPositiveInt(name, value) {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError(`${name} must be a positive safe integer, got ${String(value)}`);
    }
}
/** Throw unless `value` is a finite number in `[min, max]`. */
function assertFiniteRange(name, value, min, max) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        throw new TypeError(`${name} must be a finite number in [${min}, ${max}], got ${String(value)}`);
    }
}
/**
 * Validate an http(s) URL string and normalize it to a clean base (no query,
 * no fragment, no trailing slash).
 * @param name - config key, for the error message.
 * @param value - raw URL value.
 * @returns the normalized base URL.
 */
export function normalizeBaseUrl(name, value) {
    let parsed;
    try {
        parsed = new URL(value);
    }
    catch (error) {
        throw new TypeError(`${name} must be a valid URL, got ${JSON.stringify(value)} (${error instanceof Error ? error.message : 'invalid URL'})`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new TypeError(`${name} must use http(s), got ${JSON.stringify(parsed.protocol)}`);
    }
    parsed.search = '';
    parsed.hash = '';
    const text = parsed.href.replace(/\/+$/u, '');
    return text;
}
/**
 * Validate raw values and fill explicit defaults. Invalid enums, numeric
 * bounds, endpoints, or credentials throw here — misconfiguration fails loud
 * at mount even when the plugin is mounted without the Schemastery loader.
 * `enabled: true` with no backend also throws: an enabled exporter with
 * nowhere to send is a silent black hole, not a valid configuration.
 * @param config - raw (possibly partial) plugin config.
 * @returns the fully resolved config.
 */
export function resolveConfig(config = {}) {
    const enabled = config.enabled ?? false;
    const otlpRaw = config.otlp ?? null;
    const langfuseRaw = config.langfuse ?? null;
    if (enabled && otlpRaw === null && langfuseRaw === null) {
        throw new TypeError('enabled: true requires at least one backend (otlp or langfuse)');
    }
    const otlp = otlpRaw === null ? undefined : (() => {
        const endpoint = normalizeBaseUrl('otlp.endpoint', otlpRaw.endpoint);
        if (endpoint.endsWith('/v1/traces') || endpoint.endsWith('/v1/metrics')) {
            throw new TypeError('otlp.endpoint must be the OTLP base URL (e.g. http://localhost:4318); /v1/traces and /v1/metrics are appended');
        }
        if ((otlpRaw.serviceName ?? 'deepseek-harness').trim().length === 0) {
            throw new TypeError('otlp.serviceName must be a non-empty string');
        }
        const timeoutMs = otlpRaw.timeoutMs ?? 10_000;
        assertPositiveInt('otlp.timeoutMs', timeoutMs);
        return {
            endpoint,
            serviceName: (otlpRaw.serviceName ?? 'deepseek-harness').trim(),
            serviceVersion: otlpRaw.serviceVersion === undefined ? undefined : otlpRaw.serviceVersion,
            headers: { ...otlpRaw.headers },
            timeoutMs,
        };
    })();
    const langfuse = langfuseRaw === null ? undefined : (() => {
        const baseUrl = normalizeBaseUrl('langfuse.baseUrl', langfuseRaw.baseUrl ?? 'https://cloud.langfuse.com');
        if (langfuseRaw.publicKey.trim().length === 0) {
            throw new TypeError('langfuse.publicKey must be a non-empty string');
        }
        if (langfuseRaw.secretKey.trim().length === 0) {
            throw new TypeError('langfuse.secretKey must be a non-empty string');
        }
        const timeoutMs = langfuseRaw.timeoutMs ?? 10_000;
        assertPositiveInt('langfuse.timeoutMs', timeoutMs);
        return {
            baseUrl,
            publicKey: langfuseRaw.publicKey.trim(),
            secretKey: langfuseRaw.secretKey.trim(),
            release: langfuseRaw.release === undefined ? undefined : langfuseRaw.release,
            traceName: langfuseRaw.traceName ?? 'session {session} turn {turn}',
            tags: [...(langfuseRaw.tags ?? [])],
            timeoutMs,
        };
    })();
    const captureRaw = config.capture ?? {};
    const llmRaw = config.llm ?? {};
    const metadataRaw = config.metadata ?? {};
    const metricsRaw = config.metrics ?? {};
    const batchRaw = config.batch ?? {};
    const batch = {
        maxRecords: batchRaw.maxRecords ?? 256,
        flushIntervalMs: batchRaw.flushIntervalMs ?? 5_000,
        maxQueueRecords: batchRaw.maxQueueRecords ?? 2_000,
        maxBufferRecords: batchRaw.maxBufferRecords ?? 10_000,
        bufferRetryIntervalMs: batchRaw.bufferRetryIntervalMs ?? 30_000,
    };
    assertPositiveInt('batch.maxRecords', batch.maxRecords);
    assertPositiveInt('batch.flushIntervalMs', batch.flushIntervalMs);
    assertPositiveInt('batch.maxQueueRecords', batch.maxQueueRecords);
    assertPositiveInt('batch.maxBufferRecords', batch.maxBufferRecords);
    assertPositiveInt('batch.bufferRetryIntervalMs', batch.bufferRetryIntervalMs);
    const retryRaw = config.retry ?? {};
    const retry = {
        maxAttempts: retryRaw.maxAttempts ?? 5,
        baseDelayMs: retryRaw.baseDelayMs ?? 1_000,
        maxDelayMs: retryRaw.maxDelayMs ?? 60_000,
    };
    assertPositiveInt('retry.maxAttempts', retry.maxAttempts);
    assertPositiveInt('retry.baseDelayMs', retry.baseDelayMs);
    assertPositiveInt('retry.maxDelayMs', retry.maxDelayMs);
    assertFiniteRange('retry.factor', retryRaw.factor ?? 2, 1, 1_000);
    const sanitizeRaw = config.sanitize ?? {};
    const sanitize = {
        enabled: sanitizeRaw.enabled ?? true,
        redactKeys: [...ALWAYS_REDACT_KEYS, ...(sanitizeRaw.redactKeys ?? [])],
        redactPatterns: compilePatterns([
            ...BUILTIN_REDACT_PATTERNS.map(pattern => pattern.source),
            ...(sanitizeRaw.redactPatterns ?? []),
        ]),
        truncatePromptChars: sanitizeRaw.truncatePromptChars ?? 4_000,
        truncateCompletionChars: sanitizeRaw.truncateCompletionChars ?? 4_000,
        truncateToolInputChars: sanitizeRaw.truncateToolInputChars ?? 2_000,
        truncateToolOutputChars: sanitizeRaw.truncateToolOutputChars ?? 2_000,
        truncateAttributeChars: sanitizeRaw.truncateAttributeChars ?? 512,
    };
    assertNonNegativeInt('sanitize.truncatePromptChars', sanitize.truncatePromptChars);
    assertNonNegativeInt('sanitize.truncateCompletionChars', sanitize.truncateCompletionChars);
    assertNonNegativeInt('sanitize.truncateToolInputChars', sanitize.truncateToolInputChars);
    assertNonNegativeInt('sanitize.truncateToolOutputChars', sanitize.truncateToolOutputChars);
    assertPositiveInt('sanitize.truncateAttributeChars', sanitize.truncateAttributeChars);
    const pricing = (config.pricing ?? []).map((rule, index) => {
        if (typeof rule.model !== 'string' || rule.model.trim().length === 0) {
            throw new TypeError(`pricing[${index}].model must be a non-empty string`);
        }
        if (typeof rule.inputPerToken !== 'number' || !Number.isFinite(rule.inputPerToken) || rule.inputPerToken < 0) {
            throw new TypeError(`pricing[${index}].inputPerToken must be a non-negative finite number`);
        }
        if (typeof rule.outputPerToken !== 'number' || !Number.isFinite(rule.outputPerToken) || rule.outputPerToken < 0) {
            throw new TypeError(`pricing[${index}].outputPerToken must be a non-negative finite number`);
        }
        return {
            ...(rule.provider === undefined ? {} : { provider: rule.provider }),
            model: rule.model.trim(),
            inputPerToken: rule.inputPerToken,
            outputPerToken: rule.outputPerToken,
            ...(rule.cacheReadPerToken === undefined ? {} : { cacheReadPerToken: rule.cacheReadPerToken }),
            ...(rule.cacheWritePerToken === undefined ? {} : { cacheWritePerToken: rule.cacheWritePerToken }),
        };
    });
    return {
        enabled,
        otlp,
        langfuse,
        capture: {
            turns: captureRaw.turns ?? true,
            steps: captureRaw.steps ?? true,
            tools: captureRaw.tools ?? true,
            llm: captureRaw.llm ?? true,
        },
        llm: {
            prompt: llmRaw.prompt ?? true,
            completion: llmRaw.completion ?? true,
            reasoning: llmRaw.reasoning ?? true,
        },
        metadata: {
            sessionId: metadataRaw.sessionId ?? true,
            cwd: metadataRaw.cwd ?? false,
            agentPreset: metadataRaw.agentPreset ?? true,
            model: metadataRaw.model ?? true,
        },
        metrics: {
            tokens: metricsRaw.tokens ?? true,
            cost: metricsRaw.cost ?? true,
            contextTokens: metricsRaw.contextTokens ?? true,
        },
        pricing,
        sanitize,
        batch,
        retry: { ...retry, factor: retryRaw.factor ?? 2 },
        remote: config.remote?.enabled ?? false,
    };
}
/** Compile user regexes at mount; an invalid pattern fails loud before any export runs. */
function compilePatterns(patterns) {
    return patterns.map((pattern, index) => {
        try {
            return new RegExp(pattern, 'gu');
        }
        catch (error) {
            throw new TypeError(`sanitize.redactPatterns[${index}] is not a valid regular expression: ${error instanceof Error ? error.message : String(error)}`);
        }
    });
}
//# sourceMappingURL=config.js.map