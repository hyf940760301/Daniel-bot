import z from "@deepseek-ai/schemastery";
import { defineDomain } from "@deepseek-ai/dsh-storage-domain";
import { z as z$1 } from "zod";
import { createHash } from "node:crypto";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
// src/config.ts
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
/** Schemastery schema: the loader validates and fills defaults before `apply`. */
const Config = z.object({
	enabled: z.boolean().default(false),
	otlp: z.union([z.object({
		endpoint: z.string().required(),
		serviceName: z.string().default("deepseek-harness"),
		serviceVersion: z.string(),
		headers: z.dict(z.string()).default({}),
		timeoutMs: z.number().default(1e4)
	}), z.const(null)]).default(null),
	langfuse: z.union([z.object({
		baseUrl: z.string().default("https://cloud.langfuse.com"),
		publicKey: z.string().required(),
		secretKey: z.string().required(),
		release: z.string(),
		traceName: z.string().default("session {session} turn {turn}"),
		userId: z.string().optional(),
		tags: z.array(z.string()).default([]),
		timeoutMs: z.number().default(1e4)
	}), z.const(null)]).default(null),
	capture: z.object({
		turns: z.boolean().default(true),
		steps: z.boolean().default(true),
		tools: z.boolean().default(true),
		llm: z.boolean().default(true)
	}).default({
		turns: true,
		steps: true,
		tools: true,
		llm: true
	}),
	llm: z.object({
		prompt: z.boolean().default(true),
		completion: z.boolean().default(true),
		reasoning: z.boolean().default(true)
	}).default({
		prompt: true,
		completion: true,
		reasoning: true
	}),
	metadata: z.object({
		sessionId: z.boolean().default(true),
		cwd: z.boolean().default(false),
		agentPreset: z.boolean().default(true),
		model: z.boolean().default(true)
	}).default({
		sessionId: true,
		cwd: false,
		agentPreset: true,
		model: true
	}),
	metrics: z.object({
		tokens: z.boolean().default(true),
		cost: z.boolean().default(true),
		contextTokens: z.boolean().default(true)
	}).default({
		tokens: true,
		cost: true,
		contextTokens: true
	}),
	pricing: z.array(z.object({
		provider: z.string(),
		model: z.string().required(),
		inputPerToken: z.number().required(),
		outputPerToken: z.number().required(),
		cacheReadPerToken: z.number(),
		cacheWritePerToken: z.number()
	})).default([]),
	sanitize: z.object({
		enabled: z.boolean().default(true),
		redactKeys: z.array(z.string()).default([]),
		redactPatterns: z.array(z.string()).default([]),
		truncatePromptChars: z.number().default(4e3),
		truncateCompletionChars: z.number().default(4e3),
		truncateToolInputChars: z.number().default(2e3),
		truncateToolOutputChars: z.number().default(2e3),
		truncateAttributeChars: z.number().default(512)
	}).default({
		enabled: true,
		redactKeys: [],
		redactPatterns: [],
		truncatePromptChars: 4e3,
		truncateCompletionChars: 4e3,
		truncateToolInputChars: 2e3,
		truncateToolOutputChars: 2e3,
		truncateAttributeChars: 512
	}),
	batch: z.object({
		maxRecords: z.number().default(256),
		flushIntervalMs: z.number().default(5e3),
		maxQueueRecords: z.number().default(2e3),
		maxBufferRecords: z.number().default(1e4),
		bufferRetryIntervalMs: z.number().default(3e4)
	}).default({
		maxRecords: 256,
		flushIntervalMs: 5e3,
		maxQueueRecords: 2e3,
		maxBufferRecords: 1e4,
		bufferRetryIntervalMs: 3e4
	}),
	retry: z.object({
		maxAttempts: z.number().default(5),
		baseDelayMs: z.number().default(1e3),
		factor: z.number().default(2),
		maxDelayMs: z.number().default(6e4)
	}).default({
		maxAttempts: 5,
		baseDelayMs: 1e3,
		factor: 2,
		maxDelayMs: 6e4
	}),
	remote: z.object({ enabled: z.boolean().default(false) }).default({ enabled: false })
});
/** The redaction key substrings always applied, even with an empty `redactKeys`. */
const ALWAYS_REDACT_KEYS = [
	"key",
	"token",
	"secret",
	"password",
	"authorization",
	"credential"
];
/** Built-in secret patterns applied before the configured `redactPatterns`. */
const BUILTIN_REDACT_PATTERNS = [
	/\bsk-[A-Za-z0-9]{16,}\b/u,
	/\bghp_[A-Za-z0-9]{20,}\b/u,
	/\bgho_[A-Za-z0-9]{20,}\b/u,
	/\bAKIA[0-9A-Z]{16}\b/u,
	/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/u,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[A-Za-z0-9+/=\s]*-----END [A-Z ]*PRIVATE KEY-----/u
];
/** Throw unless `value` is a non-negative safe integer. */
function assertNonNegativeInt(name, value) {
	if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative safe integer, got ${String(value)}`);
}
/** Throw unless `value` is a positive safe integer. */
function assertPositiveInt(name, value) {
	if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${name} must be a positive safe integer, got ${String(value)}`);
}
/** Throw unless `value` is a finite number in `[min, max]`. */
function assertFiniteRange(name, value, min, max) {
	if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new TypeError(`${name} must be a finite number in [${min}, ${max}], got ${String(value)}`);
}
/**
* Validate an http(s) URL string and normalize it to a clean base (no query,
* no fragment, no trailing slash).
* @param name - config key, for the error message.
* @param value - raw URL value.
* @returns the normalized base URL.
*/
function normalizeBaseUrl(name, value) {
	let parsed;
	try {
		parsed = new URL(value);
	} catch (error) {
		throw new TypeError(`${name} must be a valid URL, got ${JSON.stringify(value)} (${error instanceof Error ? error.message : "invalid URL"})`);
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new TypeError(`${name} must use http(s), got ${JSON.stringify(parsed.protocol)}`);
	parsed.search = "";
	parsed.hash = "";
	return parsed.href.replace(/\/+$/u, "");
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
function resolveConfig(config = {}) {
	const enabled = config.enabled ?? false;
	const otlpRaw = config.otlp ?? null;
	const langfuseRaw = config.langfuse ?? null;
	if (enabled && otlpRaw === null && langfuseRaw === null) throw new TypeError("enabled: true requires at least one backend (otlp or langfuse)");
	const otlp = otlpRaw === null ? void 0 : (() => {
		const endpoint = normalizeBaseUrl("otlp.endpoint", otlpRaw.endpoint);
		if (endpoint.endsWith("/v1/traces") || endpoint.endsWith("/v1/metrics")) throw new TypeError("otlp.endpoint must be the OTLP base URL (e.g. http://localhost:4318); /v1/traces and /v1/metrics are appended");
		if ((otlpRaw.serviceName ?? "deepseek-harness").trim().length === 0) throw new TypeError("otlp.serviceName must be a non-empty string");
		const timeoutMs = otlpRaw.timeoutMs ?? 1e4;
		assertPositiveInt("otlp.timeoutMs", timeoutMs);
		return {
			endpoint,
			serviceName: (otlpRaw.serviceName ?? "deepseek-harness").trim(),
			serviceVersion: otlpRaw.serviceVersion === void 0 ? void 0 : otlpRaw.serviceVersion,
			headers: { ...otlpRaw.headers },
			timeoutMs
		};
	})();
	const langfuse = langfuseRaw === null ? void 0 : (() => {
		const baseUrl = normalizeBaseUrl("langfuse.baseUrl", langfuseRaw.baseUrl ?? "https://cloud.langfuse.com");
		if (langfuseRaw.publicKey.trim().length === 0) throw new TypeError("langfuse.publicKey must be a non-empty string");
		if (langfuseRaw.secretKey.trim().length === 0) throw new TypeError("langfuse.secretKey must be a non-empty string");
		const timeoutMs = langfuseRaw.timeoutMs ?? 1e4;
		assertPositiveInt("langfuse.timeoutMs", timeoutMs);
		return {
			baseUrl,
			publicKey: langfuseRaw.publicKey.trim(),
			secretKey: langfuseRaw.secretKey.trim(),
			release: langfuseRaw.release === void 0 ? void 0 : langfuseRaw.release,
			traceName: langfuseRaw.traceName ?? "session {session} turn {turn}",
			userId: langfuseRaw.userId,
			tags: [...langfuseRaw.tags ?? []],
			timeoutMs
		};
	})();
	const captureRaw = config.capture ?? {};
	const llmRaw = config.llm ?? {};
	const metadataRaw = config.metadata ?? {};
	const metricsRaw = config.metrics ?? {};
	const batchRaw = config.batch ?? {};
	const batch = {
		maxRecords: batchRaw.maxRecords ?? 256,
		flushIntervalMs: batchRaw.flushIntervalMs ?? 5e3,
		maxQueueRecords: batchRaw.maxQueueRecords ?? 2e3,
		maxBufferRecords: batchRaw.maxBufferRecords ?? 1e4,
		bufferRetryIntervalMs: batchRaw.bufferRetryIntervalMs ?? 3e4
	};
	assertPositiveInt("batch.maxRecords", batch.maxRecords);
	assertPositiveInt("batch.flushIntervalMs", batch.flushIntervalMs);
	assertPositiveInt("batch.maxQueueRecords", batch.maxQueueRecords);
	assertPositiveInt("batch.maxBufferRecords", batch.maxBufferRecords);
	assertPositiveInt("batch.bufferRetryIntervalMs", batch.bufferRetryIntervalMs);
	const retryRaw = config.retry ?? {};
	const retry = {
		maxAttempts: retryRaw.maxAttempts ?? 5,
		baseDelayMs: retryRaw.baseDelayMs ?? 1e3,
		maxDelayMs: retryRaw.maxDelayMs ?? 6e4
	};
	assertPositiveInt("retry.maxAttempts", retry.maxAttempts);
	assertPositiveInt("retry.baseDelayMs", retry.baseDelayMs);
	assertPositiveInt("retry.maxDelayMs", retry.maxDelayMs);
	assertFiniteRange("retry.factor", retryRaw.factor ?? 2, 1, 1e3);
	const sanitizeRaw = config.sanitize ?? {};
	const sanitize = {
		enabled: sanitizeRaw.enabled ?? true,
		redactKeys: [...ALWAYS_REDACT_KEYS, ...sanitizeRaw.redactKeys ?? []],
		redactPatterns: compilePatterns([...BUILTIN_REDACT_PATTERNS.map((pattern) => pattern.source), ...sanitizeRaw.redactPatterns ?? []]),
		truncatePromptChars: sanitizeRaw.truncatePromptChars ?? 4e3,
		truncateCompletionChars: sanitizeRaw.truncateCompletionChars ?? 4e3,
		truncateToolInputChars: sanitizeRaw.truncateToolInputChars ?? 2e3,
		truncateToolOutputChars: sanitizeRaw.truncateToolOutputChars ?? 2e3,
		truncateAttributeChars: sanitizeRaw.truncateAttributeChars ?? 512
	};
	assertNonNegativeInt("sanitize.truncatePromptChars", sanitize.truncatePromptChars);
	assertNonNegativeInt("sanitize.truncateCompletionChars", sanitize.truncateCompletionChars);
	assertNonNegativeInt("sanitize.truncateToolInputChars", sanitize.truncateToolInputChars);
	assertNonNegativeInt("sanitize.truncateToolOutputChars", sanitize.truncateToolOutputChars);
	assertPositiveInt("sanitize.truncateAttributeChars", sanitize.truncateAttributeChars);
	const pricing = (config.pricing ?? []).map((rule, index) => {
		if (typeof rule.model !== "string" || rule.model.trim().length === 0) throw new TypeError(`pricing[${index}].model must be a non-empty string`);
		if (typeof rule.inputPerToken !== "number" || !Number.isFinite(rule.inputPerToken) || rule.inputPerToken < 0) throw new TypeError(`pricing[${index}].inputPerToken must be a non-negative finite number`);
		if (typeof rule.outputPerToken !== "number" || !Number.isFinite(rule.outputPerToken) || rule.outputPerToken < 0) throw new TypeError(`pricing[${index}].outputPerToken must be a non-negative finite number`);
		return {
			...rule.provider === void 0 ? {} : { provider: rule.provider },
			model: rule.model.trim(),
			inputPerToken: rule.inputPerToken,
			outputPerToken: rule.outputPerToken,
			...rule.cacheReadPerToken === void 0 ? {} : { cacheReadPerToken: rule.cacheReadPerToken },
			...rule.cacheWritePerToken === void 0 ? {} : { cacheWritePerToken: rule.cacheWritePerToken }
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
			llm: captureRaw.llm ?? true
		},
		llm: {
			prompt: llmRaw.prompt ?? true,
			completion: llmRaw.completion ?? true,
			reasoning: llmRaw.reasoning ?? true
		},
		metadata: {
			sessionId: metadataRaw.sessionId ?? true,
			cwd: metadataRaw.cwd ?? false,
			agentPreset: metadataRaw.agentPreset ?? true,
			model: metadataRaw.model ?? true
		},
		metrics: {
			tokens: metricsRaw.tokens ?? true,
			cost: metricsRaw.cost ?? true,
			contextTokens: metricsRaw.contextTokens ?? true
		},
		pricing,
		sanitize,
		batch,
		retry: {
			...retry,
			factor: retryRaw.factor ?? 2
		},
		remote: config.remote?.enabled ?? false
	};
}
/** Compile user regexes at mount; an invalid pattern fails loud before any export runs. */
function compilePatterns(patterns) {
	return patterns.map((pattern, index) => {
		try {
			return new RegExp(pattern, "gu");
		} catch (error) {
			throw new TypeError(`sanitize.redactPatterns[${index}] is not a valid regular expression: ${error instanceof Error ? error.message : String(error)}`);
		}
	});
}
// src/model.ts
/**
* Validate a value read back from the durable spool: it must look like an
* export record. The spool is a durable boundary, so hostile or hand-edited
* values are rejected here instead of reaching a sink.
* @param value - the stored value.
* @returns true when the value is an {@link ExportRecord}.
*/
function isExportRecord(value) {
	if (typeof value !== "object" || value === null) return false;
	const record = value;
	if (record.kind === "span") return typeof record.span === "object" && record.span !== null;
	if (record.kind === "metric") return typeof record.metric === "object" && record.metric !== null;
	return false;
}
// src/spool.ts
/** One stored batch: creation time plus sanitized export records. */
const spoolBatchSchema = z$1.object({
	createdAt: z$1.number().int().nonnegative(),
	records: z$1.array(z$1.unknown())
});
/** The dsh-observe storage domain declaration. */
const observeDomainSpec = defineDomain({
	name: "observe",
	version: 1,
	tables: { spool: { valueSchema: spoolBatchSchema } }
});
/** A monotonic, zero-padded key for lexicographically ordered batches. */
function batchKey(backend, seq) {
	return `${backend}:${String(seq).padStart(16, "0")}`;
}
/**
* The offline buffer over one storage-domain table. The domain itself is
* opened and closed by the runtime; the spool only owns the table handle.
*/
var Spool = class {
	table;
	maxBufferRecords;
	onDropped;
	onInvalid;
	nextSeq = 0;
	bufferedRecords = 0;
	/**
	* @param table - the domain `spool` table handle.
	* @param maxBufferRecords - total record bound across all backends.
	* @param onDropped - receives the count of records dropped by bound eviction.
	* @param onInvalid - receives the count of stored records rejected by validation.
	*/
	constructor(table, maxBufferRecords, onDropped, onInvalid) {
		this.table = table;
		this.maxBufferRecords = maxBufferRecords;
		this.onDropped = onDropped;
		this.onInvalid = onInvalid;
		for (const [key, value] of this.table.entries()) {
			const match = /^[a-z]+:(\d+)$/u.exec(key);
			if (match !== null && match[1] !== void 0) this.nextSeq = Math.max(this.nextSeq, Number(match[1]) + 1);
			this.bufferedRecords += value.records.length;
		}
	}
	/** All batches in chronological write order (createdAt, then key). */
	ordered() {
		return [...this.table.entries()].sort((left, right) => left[1].createdAt - right[1].createdAt || left[0].localeCompare(right[0]));
	}
	/**
	* Spill one batch into the buffer, enforcing the record bound: when the
	* batch alone exceeds the bound only its newest records are kept, and
	* otherwise the oldest stored batches are evicted until it fits. Drops
	* are reported through {@link onDropped}.
	* @param backend - the owning backend.
	* @param records - sanitized records to persist.
	* @returns resolution after the write and any evictions.
	*/
	async push(backend, records) {
		if (records.length === 0) return;
		let kept = records;
		let dropped = 0;
		if (kept.length > this.maxBufferRecords) {
			dropped += kept.length - this.maxBufferRecords;
			kept = kept.slice(kept.length - this.maxBufferRecords);
		}
		while (this.bufferedRecords + kept.length > this.maxBufferRecords) {
			const oldest = this.ordered()[0];
			if (oldest === void 0) break;
			await this.table.delete(oldest[0]);
			this.bufferedRecords -= oldest[1].records.length;
			dropped += oldest[1].records.length;
		}
		const key = batchKey(backend, this.nextSeq);
		this.nextSeq += 1;
		await this.table.put(key, {
			createdAt: Date.now(),
			records: kept
		});
		this.bufferedRecords += kept.length;
		if (dropped > 0) this.onDropped(dropped);
	}
	/**
	* Read the oldest batches of one backend, up to a record budget. Stored
	* records that fail {@link isExportRecord} are dropped from the returned
	* set (and reported through {@link onInvalid}) but stay on disk until a
	* later `remove` deletes their batch.
	* @param backend - the backend to read.
	* @param maxRecords - record budget for one drain cycle.
	* @returns the batches (fully consumed, delete as a unit) and their records.
	*/
	peek(backend, maxRecords) {
		const prefix = `${backend}:`;
		const batches = [];
		const records = [];
		for (const [key, value] of this.ordered()) {
			if (!key.startsWith(prefix)) continue;
			const valid = [];
			for (const record of value.records) if (isExportRecord(record)) valid.push(record);
			if (valid.length !== value.records.length) this.onInvalid(value.records.length - valid.length);
			batches.push({
				backend,
				key,
				createdAt: value.createdAt,
				records: valid
			});
			records.push(...valid);
			if (records.length >= maxRecords) break;
		}
		return {
			batches,
			records
		};
	}
	/**
	* Delete delivered batches.
	* @param batches - the batches that were exported successfully.
	* @returns resolution after every delete.
	*/
	async remove(batches) {
		await Promise.all(batches.map((batch) => this.table.delete(batch.key)));
		for (const batch of batches) this.bufferedRecords -= batch.records.length;
	}
	/**
	* Per-backend occupancy.
	* @returns batch and record counts per backend.
	*/
	counts() {
		const counts = {
			otlp: {
				batches: 0,
				records: 0
			},
			langfuse: {
				batches: 0,
				records: 0
			}
		};
		for (const [key, value] of this.table.entries()) {
			const backend = key.startsWith("otlp:") ? "otlp" : "langfuse";
			counts[backend].batches += 1;
			counts[backend].records += value.records.length;
		}
		return counts;
	}
};
/**
* Open the offline buffer over an already-opened domain.
* @param domain - the opened `observe` domain.
* @param maxBufferRecords - total record bound.
* @param onDropped - drop callback (bound eviction).
* @param onInvalid - invalid-record callback (durable-boundary validation).
* @returns the spool handle.
*/
function openSpool(domain, maxBufferRecords, onDropped, onInvalid) {
	return new Spool(domain.table("spool"), maxBufferRecords, onDropped, onInvalid);
}
/**
* The offline buffer's degraded stand-in, used when the storage domain could
* not be opened at mount (storageDomain is single-open per name, so a hot
* reload racing the previous instance's close fails the second open).
* Nothing is persisted and drains are no-ops; the runtime reports the
* degradation once at mount and keeps exporting in memory.
*/
var DroppingSpool = class {
	/** Records that would have been spilled into the durable buffer. */
	dropped = 0;
	/** Count the records the durable buffer would have held. */
	async push(_backend, records) {
		this.dropped += records.length;
	}
	/** Nothing is durable, so a drain always finds an empty buffer. */
	peek() {
		return {
			batches: [],
			records: []
		};
	}
	/** No stored batches exist to delete. */
	async remove() {}
	/** Occupancy of a buffer that holds nothing. */
	counts() {
		return {
			otlp: {
				batches: 0,
				records: 0
			},
			langfuse: {
				batches: 0,
				records: 0
			}
		};
	}
};
// src/ids.ts
/**
* Deterministic span and trace ids. Ids are SHA-256 digests of the session
* identity plus structural keys, truncated to the widths each backend
* requires (OTel: 16-byte trace ids / 8-byte span ids; Langfuse: 32-hex
* observation and trace ids). Determinism is a feature: replaying the same
* session log produces the same ids, so backends deduplicate re-exports
* instead of double-counting.
* @module dsh-observe/ids
*/
/**
* Digest joined structural parts to a fixed hex string.
* @param parts - the structural identity parts.
* @param bytes - digest length in bytes.
* @returns lowercase hex, `bytes * 2` characters.
*/
function digest(parts, bytes) {
	const hash = createHash("sha256");
	for (const part of parts) {
		hash.update("|");
		hash.update(typeof part);
		hash.update("=");
		hash.update(String(part));
	}
	return hash.digest("hex").slice(0, bytes * 2);
}
/**
* OTel trace id for one session turn (16 bytes, 32 hex chars).
* @param sessionId - the session identity.
* @param turn - the turn number.
* @returns the trace id.
*/
function otelTraceId(sessionId, turn) {
	return digest([
		"trace",
		sessionId,
		turn
	], 16);
}
/**
* OTel span id for one span (8 bytes, 16 hex chars).
* @param parts - the span's structural identity.
* @returns the span id.
*/
function otelSpanId(...parts) {
	return digest(["span", ...parts], 8);
}
/**
* Langfuse trace id for one session turn (32 hex chars).
* @param sessionId - the session identity.
* @param turn - the turn number.
* @returns the trace id.
*/
function langfuseTraceId(sessionId, turn) {
	return digest([
		"langfuse-trace",
		sessionId,
		turn
	], 16);
}
/**
* Langfuse observation or event id (32 hex chars).
* @param parts - the observation's structural identity.
* @returns the id.
*/
function langfuseId(...parts) {
	return digest(["langfuse", ...parts], 16);
}
// src/version.ts
/**
* Package version stamp shared by build artifacts (OTLP instrumentation
* scope) and the release script. `scripts/release.mjs` bumps this string
* together with package.json; tests/version.spec.ts trips when the two
* drift apart.
* @module dsh-observe/version
*/
/** The dsh-observe package version, kept in sync with package.json. */
const VERSION = "0.2.31";
// src/sinks.ts
/** POST a JSON body with a timeout; throws on non-2xx. */
async function postJson(url, headers, body, timeoutMs) {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...headers
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(timeoutMs)
	});
	if (!response.ok) throw new Error(`${url} responded ${response.status} ${response.statusText}`);
}
/** Encode one attribute value in OTLP/JSON form. */
function otlpValue(value) {
	if (typeof value === "string") return { stringValue: value };
	if (typeof value === "boolean") return { boolValue: value };
	if (Number.isInteger(value)) return { intValue: String(value) };
	return { doubleValue: value };
}
/** Encode one key/value pair as an OTLP/JSON attribute. */
function otlpAttribute(key, value) {
	return {
		key,
		value: otlpValue(value)
	};
}
/** OTel span status code. */
const STATUS_CODE_OK = 1;
const STATUS_CODE_ERROR = 2;
/** OTel span kind: INTERNAL. */
const SPAN_KIND_INTERNAL = 1;
/** OTel span kind: CLIENT (the GenAI semantic convention kind for LLM requests). */
const SPAN_KIND_CLIENT = 3;
/** Name of one span record, shared by both backends. */
function spanName(span) {
	switch (span.kind) {
		case "turn": return `turn ${span.turn}`;
		case "step": return `step ${span.turn}.${String(span.step)}`;
		case "tool": return `tool ${span.tool?.name ?? "unknown"}`;
		case "llm": return "gen_ai.client.request";
	}
}
/** OTel span id of one span record. */
function spanIdOf(span) {
	switch (span.kind) {
		case "turn": return otelSpanId(span.sessionId, span.turn, "turn");
		case "step": return otelSpanId(span.sessionId, span.turn, span.step ?? -1, "step");
		case "tool": return otelSpanId(span.sessionId, span.turn, span.step ?? -1, span.callId ?? "tool");
		case "llm": return otelSpanId(span.sessionId, span.turn, span.step ?? -1, "llm");
	}
}
/** Parent OTel span id of one span record (step/tool/llm parent under their step span). */
function parentSpanIdOf(span) {
	if (span.kind === "turn") return void 0;
	return otelSpanId(span.sessionId, span.turn, span.step ?? -1, "step");
}
/** ISO-8601 timestamp of Unix nanoseconds (Langfuse wire format). */
function isoTimestamp(unixNano) {
	return new Date(Math.floor(unixNano / 1e6)).toISOString();
}
/** One span in OTLP/JSON wire form. */
function otlpSpan(span) {
	const attributes = Object.entries(span.attributes).map(([key, value]) => otlpAttribute(key, value));
	if (span.tool !== void 0) {
		attributes.push(otlpAttribute("tool.name", span.tool.name));
		attributes.push(otlpAttribute("tool.status", span.tool.status));
		attributes.push(otlpAttribute("tool.attempt", span.tool.attempt));
		attributes.push(otlpAttribute("tool.retries", span.tool.retries));
		if (span.tool.input !== void 0) attributes.push(otlpAttribute("tool.input", span.tool.input));
		if (span.tool.output !== void 0) attributes.push(otlpAttribute("tool.output", span.tool.output));
		if (span.tool.errorName !== void 0) attributes.push(otlpAttribute("tool.error.name", span.tool.errorName));
		if (span.tool.errorCode !== void 0) attributes.push(otlpAttribute("tool.error.code", span.tool.errorCode));
	}
	if (span.llm !== void 0) {
		attributes.push(otlpAttribute("gen_ai.operation.name", "chat"));
		if (span.llm.provider !== void 0) attributes.push(otlpAttribute("gen_ai.system", span.llm.provider));
		if (span.llm.model !== void 0) {
			attributes.push(otlpAttribute("gen_ai.request.model", span.llm.model));
			attributes.push(otlpAttribute("gen_ai.response.model", span.llm.model));
		}
		if (span.llm.finishReason !== void 0) attributes.push(otlpAttribute("gen_ai.response.finish_reason", span.llm.finishReason));
		if (span.llm.ttftMs !== void 0) attributes.push(otlpAttribute("gen_ai.client.time_to_first_token", span.llm.ttftMs));
		if (span.llm.costUsd !== void 0) attributes.push(otlpAttribute("gen_ai.usage.cost", span.llm.costUsd));
		for (const [key, value] of usageAttributes(span.llm.usage)) attributes.push(otlpAttribute(key, value));
	}
	const events = [];
	if (span.llm?.input !== void 0) events.push({
		name: "gen_ai.prompt",
		attributes: [otlpAttribute("gen_ai.prompt", span.llm.input)]
	});
	if (span.llm?.output !== void 0 || span.llm?.reasoning !== void 0) {
		const completion = [];
		if (span.llm?.output !== void 0) completion.push(otlpAttribute("gen_ai.completion", span.llm.output));
		if (span.llm?.reasoning !== void 0) completion.push(otlpAttribute("gen_ai.completion.reasoning", span.llm.reasoning));
		events.push({
			name: "gen_ai.completion",
			attributes: completion
		});
	}
	const error = span.status === "error";
	return {
		traceId: otelTraceId(span.sessionId, span.turn),
		spanId: spanIdOf(span),
		...parentSpanIdOf(span) === void 0 ? {} : { parentSpanId: parentSpanIdOf(span) },
		name: spanName(span),
		kind: span.llm === void 0 ? SPAN_KIND_INTERNAL : SPAN_KIND_CLIENT,
		startTimeUnixNano: String(span.startUnixNano),
		endTimeUnixNano: String(span.endUnixNano),
		attributes,
		events,
		status: {
			code: error ? STATUS_CODE_ERROR : STATUS_CODE_OK,
			message: error ? spanError(span) : ""
		}
	};
}
/** Flatten usage counts to `gen_ai.usage.*` attributes (the GenAI semantic convention). */
function usageAttributes(usage) {
	if (usage === void 0) return [];
	return [
		["gen_ai.usage.input_tokens", usage.input],
		["gen_ai.usage.output_tokens", usage.output],
		["gen_ai.usage.cache_read_tokens", usage.cacheRead],
		["gen_ai.usage.cache_write_tokens", usage.cacheWrite],
		["gen_ai.usage.reasoning_tokens", usage.reasoning]
	];
}
/** Error message for a failed span's status. */
function spanError(span) {
	if (span.tool?.errorCode !== void 0) return `tool ${span.tool.name}: ${span.tool.errorCode}`;
	if (span.tool !== void 0) return `tool ${span.tool.name}: aborted`;
	return "span closed with error status";
}
/** A stable key for one metric aggregation: JSON over name + sorted attributes. */
function metricKey(metric) {
	const attributes = Object.fromEntries(Object.entries(metric.attributes).sort(([left], [right]) => left.localeCompare(right)));
	return JSON.stringify({
		name: metric.name,
		attributes
	});
}
/** Parse a metric aggregation key back into name + attributes. */
function parseMetricKey(key) {
	const parsed = JSON.parse(key);
	return {
		name: parsed.name,
		attributes: parsed.attributes
	};
}
/** An OTLP/JSON metric attribute (string values only). */
function otlpMetricAttributes(attributes) {
	return Object.entries(attributes).map(([key, value]) => otlpAttribute(key, value));
}
/** OTel aggregation temporality: cumulative. */
const AGGREGATION_TEMPORALITY_CUMULATIVE = 2;
/**
* The OTLP/HTTP backend. Spans POST to `{endpoint}/v1/traces`; metrics are
* aggregated here into cumulative counters (and last-write-wins gauges) and
* POSTed to `{endpoint}/v1/metrics` by a periodic flush. Cumulative
* counters make a lost metric flush self-healing — the next flush carries
* the totals — which is why metrics intentionally bypass the retry/spool
* pipeline that protects spans.
*/
var OtlpSink = class {
	config;
	logger;
	name = "otlp";
	counters = /* @__PURE__ */ new Map();
	gauges = /* @__PURE__ */ new Map();
	metricsDirty = false;
	/**
	* @param config - the resolved OTLP backend config.
	* @param logger - the plugin logger.
	*/
	constructor(config, logger) {
		this.config = config;
		this.logger = logger;
	}
	/**
	* Fold one metric sample into the aggregation state. Counters accumulate
	* deltas from the first-seen timestamp; gauges replace per key.
	* @param metric - the sample.
	*/
	recordMetric(metric) {
		if (metric.kind === "counter") {
			const key = metricKey(metric);
			const entry = this.counters.get(key);
			if (entry === void 0) this.counters.set(key, {
				startUnixNano: Date.now() * 1e6,
				value: metric.value
			});
			else entry.value += metric.value;
		} else this.gauges.set(metricKey(metric), metric.value);
		this.metricsDirty = true;
	}
	/**
	* Send the aggregated metrics if anything changed since the last flush.
	* A failed flush re-flags the state through the failure counter, so the
	* next cycle retries with the cumulative totals.
	* @returns resolution after the POST (or immediately when clean).
	*/
	async flushMetrics() {
		if (!this.metricsDirty) return;
		this.metricsDirty = false;
		const timeUnixNano = Date.now() * 1e6;
		const metrics = [];
		for (const [key, entry] of this.counters) {
			const { name, attributes } = parseMetricKey(key);
			metrics.push({
				name,
				unit: unitOf(name),
				sum: {
					dataPoints: [{
						attributes: otlpMetricAttributes(attributes),
						startTimeUnixNano: String(entry.startUnixNano),
						timeUnixNano: String(timeUnixNano),
						...Number.isInteger(entry.value) ? { asInt: String(entry.value) } : { asDouble: entry.value }
					}],
					aggregationTemporality: AGGREGATION_TEMPORALITY_CUMULATIVE,
					isMonotonic: true
				}
			});
		}
		for (const [key, value] of this.gauges) {
			const { name, attributes } = parseMetricKey(key);
			metrics.push({
				name,
				unit: unitOf(name),
				gauge: { dataPoints: [{
					attributes: otlpMetricAttributes(attributes),
					startTimeUnixNano: String(timeUnixNano),
					timeUnixNano: String(timeUnixNano),
					...Number.isInteger(value) ? { asInt: String(value) } : { asDouble: value }
				}] }
			});
		}
		try {
			await postJson(`${this.config.endpoint}/v1/metrics`, this.config.headers, { resourceMetrics: [{
				resource: this.resource(),
				scopeMetrics: [{
					scope: this.scope(),
					metrics
				}]
			}] }, this.config.timeoutMs);
		} catch (error) {
			this.logger.warn(`otlp: metrics flush failed: ${error instanceof Error ? error.message : String(error)}`);
			this.recordMetric({
				name: "observe.export_failures",
				kind: "counter",
				unit: "requests",
				value: 1,
				attributes: {
					backend: "otlp",
					kind: "metrics"
				}
			});
		}
	}
	async exportSpans(records) {
		const spans = records.flatMap((record) => record.kind === "span" ? [record.span] : []);
		if (spans.length === 0) return;
		await postJson(`${this.config.endpoint}/v1/traces`, this.config.headers, { resourceSpans: [{
			resource: this.resource(),
			scopeSpans: [{
				scope: this.scope(),
				spans: spans.map(otlpSpan)
			}]
		}] }, this.config.timeoutMs);
	}
	/** The OTel resource (service identity). */
	resource() {
		return { attributes: [otlpAttribute("service.name", this.config.serviceName), ...this.config.serviceVersion === void 0 ? [] : [otlpAttribute("service.version", this.config.serviceVersion)]] };
	}
	/** The instrumentation scope. */
	scope() {
		return {
			name: "dsh-observe",
			version: VERSION
		};
	}
};
/** Metric units. */
function unitOf(name) {
	if (name === "observe.cost") return "USD";
	if (name === "observe.export_failures" || name === "observe.spool_flushed") return "requests";
	return "records";
}
/**
* The Langfuse backend. Each export batch is one ingestion POST; the trace
* each observation belongs to is created (once per trace id, remembered
* after a successful POST) inside the same batch, so a batch is always
* self-contained and retries stay idempotent — Langfuse upserts on event
* ids.
*/
var LangfuseSink = class {
	config;
	logger;
	name = "langfuse";
	seenTraces = /* @__PURE__ */ new Set();
	/**
	* @param config - the resolved Langfuse backend config.
	* @param logger - the plugin logger.
	*/
	constructor(config, logger) {
		this.config = config;
		this.logger = logger;
	}
	async exportSpans(records) {
		const spans = records.flatMap((record) => record.kind === "span" ? [record.span] : []);
		if (spans.length === 0) return;
		const events = [];
		const ensured = [];
		const ensuredInBatch = /* @__PURE__ */ new Set();
		for (const span of spans) {
			const traceId = langfuseTraceId(span.sessionId, span.turn);
			if (!this.seenTraces.has(traceId) && !ensuredInBatch.has(traceId)) {
				ensuredInBatch.add(traceId);
				ensured.push(traceId);
				events.push(this.traceEvent(traceId, span));
			}
			events.push(this.observationEvent(traceId, span));
		}
		try {
			await this.post({ batch: events });
			for (const traceId of ensured) this.seenTraces.add(traceId);
		} catch (error) {
			this.logger.warn(`langfuse: export failed: ${error instanceof Error ? error.message : String(error)}`);
			throw error;
		}
	}
	/** The `trace-create` event for one turn span. */
	traceEvent(traceId, span) {
		const metadata = { ...span.attributes };
		if (span.kind === "turn") metadata["observe.span.kind"] = "turn";
		return {
			id: langfuseId("trace-event", traceId),
			timestamp: isoTimestamp(span.startUnixNano),
			type: "trace-create",
			body: {
				id: traceId,
				name: this.config.traceName.replaceAll("{session}", span.sessionId).replaceAll("{turn}", String(span.turn)),
				sessionId: span.sessionId,
				...this.config.userId === void 0 ? {} : { userId: this.config.userId },
				timestamp: isoTimestamp(span.startUnixNano),
				metadata,
				...this.config.release === void 0 ? {} : { release: this.config.release },
				...this.config.tags.length === 0 ? {} : { tags: [...this.config.tags] }
			}
		};
	}
	/** The observation event for one span (span-create or generation-create). */
	observationEvent(traceId, span) {
		if (span.llm !== void 0) return this.generationEvent(traceId, span);
		const id = span.kind === "step" ? langfuseId("step", span.sessionId, span.turn, span.step ?? -1) : langfuseId("tool", span.sessionId, span.turn, span.step ?? -1, span.callId ?? span.tool?.name ?? "tool");
		return {
			id: langfuseId("span-event", id),
			timestamp: isoTimestamp(span.startUnixNano),
			type: "span-create",
			body: {
				id,
				traceId,
				name: spanName(span),
				startTime: isoTimestamp(span.startUnixNano),
				endTime: isoTimestamp(span.endUnixNano),
				metadata: {
					...span.attributes,
					...span.tool === void 0 ? {} : { "tool.status": span.tool.status }
				},
				...span.tool?.input === void 0 ? {} : { input: span.tool.input },
				...span.tool?.output === void 0 ? {} : { output: span.tool.output },
				level: span.status === "error" ? "ERROR" : "DEFAULT"
			}
		};
	}
	/** The `generation-create` event for one LLM span. */
	generationEvent(traceId, span) {
		const id = langfuseId("generation", span.sessionId, span.turn, span.step ?? -1);
		const usage = span.llm?.usage;
		return {
			id: langfuseId("generation-event", id),
			timestamp: isoTimestamp(span.startUnixNano),
			type: "generation-create",
			body: {
				id,
				traceId,
				name: "llm.request",
				startTime: isoTimestamp(span.startUnixNano),
				endTime: isoTimestamp(span.endUnixNano),
				...span.llm?.model === void 0 ? {} : { model: span.llm.model },
				metadata: {
					...span.attributes,
					...span.llm?.costUsd === void 0 ? {} : { costUsd: span.llm.costUsd },
					...span.llm?.reasoning === void 0 ? {} : { "gen_ai.completion.reasoning": span.llm.reasoning }
				},
				...span.llm?.input === void 0 ? {} : { input: span.llm.input },
				...span.llm?.output === void 0 ? {} : { output: span.llm.output },
				...usage === void 0 ? {} : { usage: {
					input: usage.input + usage.cacheRead + usage.cacheWrite,
					output: usage.output,
					total: usage.input + usage.cacheRead + usage.cacheWrite + usage.output,
					unit: "TOKENS"
				} },
				level: span.status === "error" ? "ERROR" : "DEFAULT"
			}
		};
	}
	/** POST one ingestion batch with Basic auth. */
	async post(body) {
		const authorization = Buffer.from(`${this.config.publicKey}:${this.config.secretKey}`, "utf8").toString("base64");
		const response = await fetch(`${this.config.baseUrl}/api/public/ingestion`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Basic ${authorization}`
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(this.config.timeoutMs)
		});
		if (!response.ok) throw new Error(`langfuse ingestion responded ${response.status} ${response.statusText}`);
		const result = await response.json();
		if (Array.isArray(result.errors) && result.errors.length > 0) throw new Error(`langfuse ingestion reported ${result.errors.length} event error(s)`);
	}
};
// src/backoff.ts
/**
* Backoff delay computation for export retries: deterministic exponential
* backoff (no jitter — tests and replays stay reproducible).
* @module dsh-observe/backoff
*/
/**
* Compute the delay before the next retry attempt.
* @param consecutiveFailures - failures so far (1 = first retry).
* @param policy - the resolved retry policy.
* @returns the delay in milliseconds, capped at `maxDelayMs`.
*/
function backoffDelayMs(consecutiveFailures, policy) {
	const exponent = Math.min(consecutiveFailures, 30);
	const delay = policy.baseDelayMs * policy.factor ** exponent;
	return Math.min(delay, policy.maxDelayMs);
}
// src/pipeline.ts
/**
* One backend's delivery pipeline. Push is synchronous (the session event
* hot path); all network work happens on timers or in the background.
*/
var Pipeline = class {
	options;
	queue = [];
	pending;
	inFlight = false;
	consecutiveFailures = 0;
	retryTimer;
	disposed = false;
	/**
	* @param options - the pipeline options (copied, never mutated).
	*/
	constructor(options) {
		this.options = options;
	}
	/** Records currently queued or awaiting retry. */
	get depth() {
		return this.queue.length + (this.pending?.length ?? 0);
	}
	/** The backend this pipeline delivers to (`otlp` / `langfuse`). */
	get name() {
		return this.options.name;
	}
	/**
	* Queue one record. A disabled runtime drops it (counted); a full queue
	* spills it straight into the durable buffer (bounded; oldest records
	* there are evicted first).
	* @param record - the owned, sanitized record.
	*/
	push(record) {
		if (this.disposed) return;
		if (!this.options.isEnabled()) {
			this.options.onMetric({
				name: "observe.dropped",
				kind: "counter",
				unit: "records",
				value: 1,
				attributes: {
					reason: "disabled",
					backend: this.options.name
				}
			});
			return;
		}
		if (this.queue.length < this.options.batch.maxQueueRecords) {
			this.queue.push(record);
			if (this.queue.length >= this.options.batch.maxRecords) this.kick();
			return;
		}
		this.options.spool.push(this.options.name, [record]).catch((error) => {
			this.options.logger.warn(`${this.options.name}: buffer spill failed: ${error instanceof Error ? error.message : String(error)}`);
		});
	}
	/** Start a flush immediately when no flush is already running or scheduled. */
	kick() {
		if (this.retryTimer !== void 0 || this.inFlight) return;
		this.flushOnce();
	}
	/** The periodic flush entry point. */
	async tick() {
		await this.flushOnce();
	}
	/** One flush attempt: pending retry batch first, otherwise the queue head. */
	async flushOnce() {
		if (this.inFlight || this.disposed) return;
		const batch = this.pending ?? this.queue.splice(0, this.options.batch.maxRecords);
		if (batch.length === 0) return;
		this.inFlight = true;
		try {
			await this.options.sink.exportSpans(batch);
			this.consecutiveFailures = 0;
			this.pending = void 0;
		} catch (error) {
			this.consecutiveFailures += 1;
			this.pending = batch;
			if (this.consecutiveFailures >= this.options.retry.maxAttempts) {
				this.pending = void 0;
				this.consecutiveFailures = 0;
				await this.options.spool.push(this.options.name, batch);
				this.options.onMetric({
					name: "observe.spooled",
					kind: "counter",
					unit: "records",
					value: batch.length,
					attributes: { backend: this.options.name }
				});
			} else this.scheduleRetry();
			this.options.onMetric({
				name: "observe.export_failures",
				kind: "counter",
				unit: "requests",
				value: 1,
				attributes: { backend: this.options.name }
			});
			this.options.logger.warn(`${this.options.name}: export attempt ${this.consecutiveFailures} failed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			this.inFlight = false;
		}
	}
	/** Schedule the backoff retry for the pending batch. */
	scheduleRetry() {
		if (this.disposed || this.retryTimer !== void 0) return;
		const delay = backoffDelayMs(this.consecutiveFailures, this.options.retry);
		this.retryTimer = setTimeout(() => {
			this.retryTimer = void 0;
			this.flushOnce();
		}, delay);
	}
	/**
	* Try the oldest buffered batches once. Batches that fail stay in the
	* buffer for the next cycle; success deletes them.
	*/
	async drainSpool() {
		if (this.inFlight || this.disposed) return;
		const { batches, records } = this.options.spool.peek(this.options.name, this.options.batch.maxRecords);
		if (records.length === 0) return;
		this.inFlight = true;
		try {
			await this.options.sink.exportSpans(records);
			await this.options.spool.remove(batches);
			this.consecutiveFailures = 0;
			this.options.onMetric({
				name: "observe.spool_flushed",
				kind: "counter",
				unit: "records",
				value: records.length,
				attributes: { backend: this.options.name }
			});
		} catch (error) {
			this.options.onMetric({
				name: "observe.export_failures",
				kind: "counter",
				unit: "requests",
				value: 1,
				attributes: {
					backend: this.options.name,
					kind: "buffer"
				}
			});
			this.options.logger.warn(`${this.options.name}: buffer drain failed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			this.inFlight = false;
		}
	}
	/**
	* Final flush on unload: one best-effort export of everything queued;
	* whatever fails goes to the durable buffer for the next process run.
	*/
	async dispose() {
		this.disposed = true;
		if (this.retryTimer !== void 0) {
			clearTimeout(this.retryTimer);
			this.retryTimer = void 0;
		}
		const batch = [...this.pending ?? [], ...this.queue];
		this.queue = [];
		this.pending = void 0;
		if (batch.length === 0) return;
		try {
			await this.options.sink.exportSpans(batch);
		} catch {
			try {
				await this.options.spool.push(this.options.name, batch);
			} catch (error) {
				this.options.logger.warn(`${this.options.name}: final buffer spill failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}
};
// src/pricing.ts
/**
* Compile a glob pattern (only `*` is special) to an anchored regular
* expression.
* @param pattern - the glob pattern over a model id.
* @returns the compiled matcher.
*/
function globToRegExp(pattern) {
	const escaped = pattern.replace(/[.+?^${}()|[\]\\]/gu, "\\$&").replaceAll("*", ".*");
	return new RegExp(`^${escaped}$`, "u");
}
/**
* Find the first pricing rule matching the attribution: `provider` matches
* exactly when set, `model` matches as a glob.
* @param pricing - the configured pricing table, in priority order.
* @param provider - the provider route id.
* @param model - the model id.
* @returns the first matching rule, or undefined.
*/
function findPrice(pricing, provider, model) {
	return pricing.find((rule) => (rule.provider === void 0 || rule.provider === provider) && globToRegExp(rule.model).test(model));
}
/**
* Compute the USD cost of one call under a matched rule. Cache-read and
* cache-write traffic falls back to the input price when the rule does not
* price them separately.
* @param rule - the matched pricing rule.
* @param usage - the normalized token counts.
* @returns the cost in USD.
*/
function costUsd(rule, usage) {
	const cacheRead = usage.cacheRead * (rule.cacheReadPerToken ?? rule.inputPerToken);
	const cacheWrite = usage.cacheWrite * (rule.cacheWritePerToken ?? rule.inputPerToken);
	return usage.input * rule.inputPerToken + usage.output * rule.outputPerToken + cacheRead + cacheWrite;
}
// src/project.ts
/**
* Read-only compatibility guard for the retired V3 tool-result wrapper.
*
* Structural, not a cast: a block that does not carry an array `content` is not
* a wrapper, so a future or foreign block kind that happens to reuse the
* `'tool-result'` tag cannot make the projection below recurse into nothing.
*
* This plugin is a pure consumer of tool results — it holds no path that
* constructs a message or a content block — so there is no write-side
* migration to perform here; keeping the read reachable is what lets a
* pre-upgrade session log still project the output it already showed the model.
* @param block - any block read off a logged message.
* @returns whether the block is the retired V3 tool-result wrapper.
*/
function isRetiredToolResultWrapper(block) {
	return block !== null && typeof block === "object" && block.type === "tool-result" && Array.isArray(block.content);
}
/**
* Project content blocks to one compact plain-text string. Text and
* reasoning deltas pass through verbatim; tool calls render as
* `<tool-call name(arguments)>`; images render as `[image]`. Unknown block
* types (merge-extensible) are skipped — they carry no projectable text.
* @param blocks - the model-facing content blocks.
* @returns the joined projection.
*/
function projectContent(blocks) {
	const parts = [];
	for (const block of blocks) {
		if (isRetiredToolResultWrapper(block)) {
			parts.push(projectContent(block.content));
			continue;
		}
		if (block === null || typeof block !== "object") continue;
		const typed = block;
		switch (typed.type) {
			case "text":
				parts.push(typed.text);
				break;
			case "reasoning":
				parts.push(typed.text);
				break;
			case "tool-call":
				parts.push(`<tool-call ${typed.name}(${typed.arguments})>`);
				break;
			case "image": parts.push("[image]");
		}
	}
	return parts.join("\n");
}
/**
* Narrow projection used by the completion export: keep only blocks of one
* text-bearing kind (`text` or `reasoning`). The retired V3 wrapper is still
* walked so a pre-upgrade log projects the same way it always did, but the
* two kinds are never merged.
* @param blocks - the model-facing content blocks.
* @param kind - the block kind to keep.
* @returns the joined text of that kind of block.
*/
function projectTextBlocks(blocks, kind) {
	const parts = [];
	for (const block of blocks) {
		if (isRetiredToolResultWrapper(block)) {
			parts.push(projectTextBlocks(block.content, kind));
			continue;
		}
		if (block === null || typeof block !== "object") continue;
		const typed = block;
		switch (typed.type) {
			case "text":
			case "reasoning": if (typed.type === kind) parts.push(typed.text);
		}
	}
	return parts.join("\n");
}
/**
* Project the assistant's visible answer: `text` blocks only.
*
* This is the body of `gen_ai.completion`. `reasoning` blocks are deliberately
* excluded — chain-of-thought is model-internal text that can quote the user's
* input verbatim, and merging it into the completion makes it
* indistinguishable from the final answer to a downstream backend (which would
* then price and display CoT as completion output). Tool-call and image blocks
* are not answer text either; tool calls are exported through their own tool
* spans, never folded back into the completion.
* @param blocks - the model-facing content blocks.
* @returns the joined `text` blocks (possibly empty).
*/
function projectTextContent(blocks) {
	return projectTextBlocks(blocks, "text");
}
/**
* Project the reasoning (chain-of-thought) blocks, kept separate from the
* completion. Exported only when both `llm.completion` and `llm.reasoning` are
* enabled, and never mixed into `gen_ai.completion`.
* @param blocks - the model-facing content blocks.
* @returns the joined `reasoning` blocks (possibly empty).
*/
function projectReasoningContent(blocks) {
	return projectTextBlocks(blocks, "reasoning");
}
/**
* Project one message's content.
*
* A tool-role message carries its failure flag on the MESSAGE (`isError`), not
* on any block, so it needs `projectToolMessage` to reproduce the `[error]`
* marker the model saw. Every other role keeps the plain block projection.
* @param message - the logged message.
* @returns the projection of its content.
*/
function projectMessageContent(message) {
	return message.role === "tool" ? projectToolMessage(message) : projectContent(message.content);
}
/**
* Project one first-class V4 tool-role message, surfacing its failure flag.
*
* V4 moved the tool result out of the content blocks and onto the message, so
* the `[error]` marker has to be appended here — projecting the blocks alone
* would drop it and report a failed tool as a successful one.
* @param message - the logged tool-role message.
* @returns the projected result text, marked when the invocation failed.
*/
function projectToolMessage(message) {
	return projectContent(message.content) + (message.isError === true ? " [error]" : "");
}
/**
* Project one message with its role prefix.
* @param message - the logged message.
* @returns `[role] content` on one logical line.
*/
function projectMessage(message) {
	return `[${message.role}] ${projectMessageContent(message)}`;
}
// src/sanitize.ts
/** The placeholder replacing any redacted value. */
const REDACTED = "[REDACTED]";
/**
* Truncate text to a character budget, appending an ellipsis marker when
* content is cut. A budget of zero yields the empty string.
* @param text - the text to bound.
* @param budget - maximum character count (marker included).
* @returns the bounded text.
*/
function truncate(text, budget) {
	if (text.length <= budget) return text;
	if (budget <= 0) return "";
	if (budget === 1) return "…";
	return `${text.slice(0, budget - 1)}…`;
}
/**
* Apply pattern redaction to one text value: every match of every
* configured pattern (built-in secret patterns plus the user patterns) is
* replaced with {@link REDACTED}.
* @param text - the text to scan.
* @param policy - the resolved sanitization policy.
* @returns the redacted text.
*/
function redactText(text, policy) {
	if (!policy.enabled) return text;
	let out = text;
	for (const pattern of policy.redactPatterns) out = out.replace(pattern, REDACTED);
	return out;
}
/**
* Split a key name into its words (snake_case, kebab-case, and camelCase
* boundaries) for structural key redaction.
* @param key - the raw key name.
* @returns lowercase word tokens.
*/
function tokenizeKey(key) {
	return key.replace(/([a-z0-9])([A-Z])/gu, "$1 $2").split(/[^a-zA-Z0-9]+/u).map((token) => token.toLowerCase()).filter((token) => token.length > 0);
}
/**
* Whether a structural key name is redacted under the policy: any word
* token matches one of the redaction key names.
* @param key - the raw key name.
* @param policy - the resolved sanitization policy.
* @returns true when the key's value must be replaced.
*/
function isRedactedKey(key, policy) {
	if (!policy.enabled) return false;
	const tokens = tokenizeKey(key);
	const lowerKey = key.toLowerCase();
	return tokens.some((token) => policy.redactKeys.some((name) => token === name || lowerKey.includes(name)));
}
/**
* Deep-clone an arbitrary JSON value while redacting: object keys matching
* the policy are replaced with {@link REDACTED} (their children are not
* walked), and every string value is pattern-scanned. Non-JSON exotic
* values (functions, symbols, class instances) normalize to `null` — the
* session log guarantees JSON inputs, so that branch exists only as
* containment for data crossing an untrusted boundary.
* @param value - the value to sanitize.
* @param policy - the resolved sanitization policy.
* @returns a JSON-safe sanitized clone.
*/
function sanitizeJson(value, policy) {
	if (typeof value === "string") return redactText(value, policy);
	if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
	if (Array.isArray(value)) return value.map((item) => sanitizeJson(item, policy));
	if (typeof value === "object") {
		const out = {};
		for (const [key, child] of Object.entries(value)) out[key] = isRedactedKey(key, policy) ? REDACTED : sanitizeJson(child, policy);
		return out;
	}
	return null;
}
/**
* Sanitize and bound one text body: pattern redaction first, then the
* character budget.
* @param text - the text to sanitize.
* @param budget - character budget.
* @param policy - the resolved sanitization policy.
* @returns the sanitized, bounded text.
*/
function sanitizeText(text, budget, policy) {
	return truncate(redactText(text, policy), budget);
}
/**
* Sanitize a value that is either JSON text (parsed for structural key
* redaction, then re-serialized) or free-form text: a valid JSON parse gets
* the structural walk, anything else is pattern-scanned as text. Both paths
* end inside the character budget.
* @param value - the raw value (typically a tool arguments string).
* @param budget - character budget.
* @param policy - the resolved sanitization policy.
* @returns the sanitized value: re-serialized JSON when the input parsed,
*   plain text otherwise.
*/
function sanitizeJsonText(value, budget, policy) {
	try {
		const cleaned = sanitizeJson(JSON.parse(value), policy);
		return truncate(JSON.stringify(cleaned), budget);
	} catch {
		return sanitizeText(value, budget, policy);
	}
}
// src/collector.ts
/** Milliseconds → Unix nanoseconds. */
const NANO = 1e6;
/** Normalize provider usage to the export-facing token counts. */
function normalizeUsage(usage) {
	if (usage === void 0) return void 0;
	return {
		input: usage.inputTokens,
		output: usage.outputTokens,
		cacheRead: usage.cacheReadTokens ?? 0,
		cacheWrite: usage.cacheWriteTokens ?? 0,
		reasoning: usage.reasoningTokens ?? 0
	};
}
/**
* Whether a stream chunk carries visible model output (the first-token
* boundary). Local copy of the predicate host 0.1.5 exports as
* `isTokenDelta` from `@deepseek-ai/dsh-llm/assistant-stream`; kept local
* because the 0.1.2-rc.1 line has no such export and the chunk grammar is
* unchanged, so the switch below stays identical on both rulers. Empty
* deltas (heartbeats, empty tool-call frames) do not count as a first token.
* @param chunk - the stream chunk to test.
* @returns true when the chunk contains a non-empty text/reasoning/tool delta.
*/
function isTokenDelta(chunk) {
	switch (chunk.type) {
		case "text-delta":
		case "reasoning-delta": return chunk.text !== "";
		case "tool-call-delta": return chunk.argumentsDelta !== "" || chunk.name !== void 0;
		default: return false;
	}
}
/**
* Recover finish reason and first-token timing from an embedded assistant
* stream. Host 0.1.5 carries the exact timed model stream on the required
* `assistant/message.stream` field and, for a failed/cancelled/stream-errored
* attempt that never commits a message, on `assistant/attempt.stream`; the
* removed `assistant/chunk` events were the rc.1-only equivalent. Compact runs
* carry member i at `time0 + sum(dt[0..i-1])`; every member is a token-delta
* boundary, so the run's first non-empty member is the first token.
* @param state - the open step state to fill.
* @param data - the event data carrying the stream.
*/
function consumeEmbeddedStream(state, data) {
	const stream = data?.stream;
	if (!Array.isArray(stream)) return;
	const step = state.step;
	if (step === void 0) return;
	const records = stream;
	for (const record of records) {
		if (record === null || typeof record !== "object") continue;
		if (record.type === "chunk") {
			if (record.time === void 0 || record.chunk === void 0) continue;
			if (record.chunk.type === "finish") step.finishReason = record.chunk.reason.kind;
			else if (step.firstChunkUnixNano === void 0 && isTokenDelta(record.chunk)) step.firstChunkUnixNano = record.time * NANO;
			continue;
		}
		const members = record.type === "tool-call-chunks" ? record.args : record.texts;
		if (members === void 0 || members.length === 0 || record.time0 === void 0) continue;
		let time = record.time0;
		for (let index = 0; index < members.length; index += 1) {
			if (index > 0) time += record.dt?.[index - 1] ?? 0;
			if (members[index] === "") continue;
			if (step.firstChunkUnixNano === void 0) step.firstChunkUnixNano = time * NANO;
			break;
		}
	}
}
/**
* The event → span/metric collector. State lives in a WeakMap keyed by the
* live Session, so sessions the plugin stops seeing are garbage-collected.
*/
var Collector = class {
	config;
	tokenMeter;
	onSpan;
	onMetric;
	logger;
	states = /* @__PURE__ */ new WeakMap();
	/**
	* @param config - the resolved plugin config.
	* @param tokenMeter - lazy lookup of the optional token meter service.
	* @param onSpan - span sink (both pipelines).
	* @param onMetric - metric sink (OTLP aggregation).
	* @param logger - the plugin logger.
	*/
	constructor(config, tokenMeter, onSpan, onMetric, logger) {
		this.config = config;
		this.tokenMeter = tokenMeter;
		this.onSpan = onSpan;
		this.onMetric = onMetric;
		this.logger = logger;
	}
	/**
	* Fold one appended session event.
	* @param session - the session the event belongs to.
	* @param event - the appended event.
	*/
	handleEvent(session, event) {
		const state = this.stateOf(session);
		state.lastEventUnixNano = event.time * NANO;
		switch (event.type) {
			case "turn/start":
				this.turnStart(session, state, event);
				break;
			case "step/start":
				this.stepStart(session, state, event);
				break;
			case "request/header":
				state.header = event.data.header;
				if (this.config.capture.llm && this.config.llm.prompt && state.step !== void 0 && state.step.requestStartUnixNano === void 0) {
					state.step.requestStartUnixNano = event.time * NANO;
					state.step.prompt = this.capturePrompt(session, event.data.header);
				}
				break;
			case "request/context":
				state.context = event.data;
				break;
			case "assistant/message":
				consumeEmbeddedStream(state, event.data);
				this.assistantMessage(session, state, event);
				break;
			case "assistant/attempt":
				consumeEmbeddedStream(state, event.data);
				break;
			case "tool/call":
				this.toolCall(session, state, event);
				break;
			case "tool/result":
				this.toolResult(session, state, event);
				break;
			case "step/end":
				this.stepEnd(session, state, event);
				break;
			case "turn/end":
				this.turnEnd(session, state, event);
				break;
			default: this.legacyChunk(state, event);
		}
	}
	/**
	* Fold one legacy `assistant/chunk` event. The type is absent from the
	* 0.1.3+ SessionEventMap (streams are embedded in `assistant/message` and
	* `assistant/attempt`), so the read is structural and only the 0.1.2-rc.1
	* runtime line ever reaches it.
	* @param state - the session state.
	* @param event - the appended event.
	*/
	legacyChunk(state, event) {
		const legacy = event;
		if (legacy.type !== "assistant/chunk") return;
		const chunk = legacy.data?.chunk;
		const step = state.step;
		if (chunk === void 0 || step === void 0) return;
		if (chunk.type === "finish") step.finishReason = chunk.reason.kind;
		else if (step.firstChunkUnixNano === void 0 && isTokenDelta(chunk)) step.firstChunkUnixNano = legacy.time * NANO;
	}
	/**
	* Close every open span for a session leaving the store.
	* @param session - the disposed session.
	*/
	handleSessionDisposed(session) {
		const state = this.states.get(session);
		if (state === void 0) return;
		const end = state.lastEventUnixNano;
		if (state.step !== void 0) this.closeStep(session, state, state.step, end, true);
		if (state.turn !== void 0 && this.config.capture.turns) {
			const attributes = this.baseAttributes(session, state.turn.turn);
			attributes["turn.reason"] = "disposed";
			this.onSpan({
				kind: "turn",
				sessionId: session.id,
				turn: state.turn.turn,
				startUnixNano: state.turn.startUnixNano,
				endUnixNano: end,
				attributes,
				status: "error"
			});
		}
		this.states.delete(session);
	}
	stateOf(session) {
		const existing = this.states.get(session);
		if (existing !== void 0) return existing;
		const state = {
			turn: void 0,
			step: void 0,
			tools: /* @__PURE__ */ new Map(),
			header: void 0,
			context: void 0,
			lastEventUnixNano: Date.now() * NANO
		};
		this.states.set(session, state);
		return state;
	}
	turnStart(session, state, event) {
		if (state.step !== void 0) this.closeStep(session, state, state.step, event.time * NANO, true);
		if (state.turn !== void 0 && this.config.capture.turns) {
			const attributes = this.baseAttributes(session, state.turn.turn);
			attributes["turn.reason"] = "aborted";
			this.onSpan({
				kind: "turn",
				sessionId: session.id,
				turn: state.turn.turn,
				startUnixNano: state.turn.startUnixNano,
				endUnixNano: event.time * NANO,
				attributes,
				status: "error"
			});
		}
		state.turn = {
			turn: event.data.turn,
			startUnixNano: event.time * NANO
		};
	}
	stepStart(session, state, event) {
		if (state.step !== void 0) this.closeStep(session, state, state.step, event.time * NANO, true);
		state.step = {
			turn: event.data.turn,
			step: event.data.step,
			startUnixNano: event.time * NANO,
			requestStartUnixNano: void 0,
			firstChunkUnixNano: void 0,
			finishReason: void 0,
			llmClosed: false,
			prompt: void 0,
			toolCounts: /* @__PURE__ */ new Map()
		};
	}
	assistantMessage(session, state, event) {
		const step = state.step;
		if (step === void 0 || step.turn !== event.data.turn || step.step !== event.data.step) {
			this.logger.warn(`session "${session.id}": assistant/message at seq ${event.seq} has no matching open step; llm span skipped`);
			return;
		}
		if (this.config.capture.llm) {
			const start = step.requestStartUnixNano ?? step.startUnixNano;
			const end = event.time * NANO;
			const { provider, model } = this.modelOf(state);
			const usage = normalizeUsage(event.data.usage);
			const price = usage !== void 0 && provider !== void 0 && model !== void 0 ? findPrice(this.config.pricing, provider, model) : void 0;
			const cost = usage !== void 0 && price !== void 0 ? costUsd(price, usage) : void 0;
			const output = this.config.llm.completion ? sanitizeText(projectTextContent(event.data.message.content), this.config.sanitize.truncateCompletionChars, this.config.sanitize) : void 0;
			const reasoning = this.config.llm.completion && this.config.llm.reasoning ? sanitizeText(projectReasoningContent(event.data.message.content), this.config.sanitize.truncateCompletionChars, this.config.sanitize) : void 0;
			this.onSpan({
				kind: "llm",
				sessionId: session.id,
				turn: step.turn,
				step: step.step,
				startUnixNano: start,
				endUnixNano: end,
				attributes: this.baseAttributes(session, step.turn, step.step),
				status: "ok",
				llm: {
					...this.config.metadata.model && model !== void 0 ? { model } : {},
					...this.config.metadata.model && provider !== void 0 ? { provider } : {},
					...usage === void 0 ? {} : { usage },
					...step.finishReason === void 0 ? {} : { finishReason: step.finishReason },
					...step.firstChunkUnixNano === void 0 ? {} : { ttftMs: Math.max(0, Math.round((step.firstChunkUnixNano - start) / NANO)) },
					...step.prompt === void 0 ? {} : { input: step.prompt },
					...output === void 0 ? {} : { output },
					...reasoning === void 0 || reasoning === "" ? {} : { reasoning },
					...cost === void 0 ? {} : { costUsd: cost }
				}
			});
			step.llmClosed = true;
			if (usage !== void 0) this.emitUsageMetrics(provider, model, usage, cost);
		}
	}
	toolCall(_session, state, event) {
		const step = state.step;
		if (step === void 0 || step.turn !== event.data.turn || step.step !== event.data.step) return;
		if (!this.config.capture.tools) return;
		const key = `${event.data.name}\u0000${event.data.arguments}`;
		const attempt = (step.toolCounts.get(key) ?? 0) + 1;
		step.toolCounts.set(key, attempt);
		state.tools.set(event.data.callId, {
			turn: step.turn,
			step: step.step,
			name: event.data.name,
			arguments: event.data.arguments,
			startUnixNano: event.time * NANO,
			attempt
		});
	}
	toolResult(session, state, event) {
		const callId = event.data.message.source.callId;
		const open = state.tools.get(callId);
		if (open === void 0) return;
		state.tools.delete(callId);
		const status = event.data.error === void 0 ? "ok" : "error";
		const attributes = this.baseAttributes(session, open.turn, open.step);
		attributes["tool.status"] = status;
		attributes["tool.attempt"] = open.attempt;
		attributes["tool.retries"] = open.attempt - 1;
		if (event.data.error !== void 0) {
			attributes["tool.error.name"] = this.attr(event.data.error.name);
			attributes["tool.error.code"] = this.attr(event.data.error.code);
		}
		const input = sanitizeJsonText(open.arguments, this.config.sanitize.truncateToolInputChars, this.config.sanitize);
		const output = sanitizeText(projectToolMessage(event.data.message), this.config.sanitize.truncateToolOutputChars, this.config.sanitize);
		this.onSpan({
			kind: "tool",
			sessionId: session.id,
			turn: open.turn,
			step: open.step,
			callId,
			startUnixNano: open.startUnixNano,
			endUnixNano: event.time * NANO,
			attributes,
			status,
			tool: {
				name: open.name,
				status,
				...event.data.error === void 0 ? {} : {
					errorName: this.attr(event.data.error.name),
					errorCode: this.attr(event.data.error.code)
				},
				input,
				output,
				attempt: open.attempt,
				retries: open.attempt - 1
			}
		});
	}
	stepEnd(session, state, event) {
		const step = state.step;
		if (step === void 0 || step.turn !== event.data.turn || step.step !== event.data.step) return;
		this.closeStep(session, state, step, event.time * NANO, false);
	}
	turnEnd(session, state, event) {
		const turn = state.turn;
		if (turn === void 0 || turn.turn !== event.data.turn) return;
		const end = event.time * NANO;
		if (state.step !== void 0 && state.step.turn === turn.turn) this.closeStep(session, state, state.step, end, true);
		if (this.config.capture.turns) {
			const attributes = this.baseAttributes(session, turn.turn);
			attributes["turn.reason"] = event.data.reason.kind;
			if (event.data.reason.kind === "error") {
				attributes["turn.error.code"] = this.attr(event.data.reason.error.code);
				attributes["turn.error.message"] = this.attr(event.data.reason.error.message);
			} else if (event.data.reason.kind === "aborted") attributes["turn.cancel.kind"] = event.data.reason.reason.kind;
			this.onSpan({
				kind: "turn",
				sessionId: session.id,
				turn: turn.turn,
				startUnixNano: turn.startUnixNano,
				endUnixNano: end,
				attributes,
				status: event.data.reason.kind === "error" ? "error" : "ok"
			});
		}
		state.turn = void 0;
	}
	/** Close one step: dangling LLM span, dangling tool spans, the step span, and the context gauge. */
	closeStep(session, state, step, endUnixNano, forced) {
		if (this.config.capture.llm && !step.llmClosed && step.requestStartUnixNano !== void 0) {
			const attributes = this.baseAttributes(session, step.turn, step.step);
			attributes["observe.incomplete"] = true;
			this.onSpan({
				kind: "llm",
				sessionId: session.id,
				turn: step.turn,
				step: step.step,
				startUnixNano: step.requestStartUnixNano,
				endUnixNano,
				attributes,
				status: "error",
				llm: { ...step.finishReason === void 0 ? {} : { finishReason: step.finishReason } }
			});
			step.llmClosed = true;
		}
		for (const [callId, open] of [...state.tools]) {
			if (open.turn !== step.turn || open.step !== step.step) continue;
			state.tools.delete(callId);
			const attributes = this.baseAttributes(session, open.turn, open.step);
			attributes["tool.status"] = "error";
			attributes["tool.attempt"] = open.attempt;
			attributes["tool.retries"] = open.attempt - 1;
			attributes["tool.error.code"] = "ABORTED";
			attributes["observe.incomplete"] = true;
			this.onSpan({
				kind: "tool",
				sessionId: session.id,
				turn: open.turn,
				step: open.step,
				callId,
				startUnixNano: open.startUnixNano,
				endUnixNano,
				attributes,
				status: "error",
				tool: {
					name: open.name,
					status: "error",
					errorCode: "ABORTED",
					attempt: open.attempt,
					retries: open.attempt - 1
				}
			});
		}
		if (this.config.capture.steps) {
			const attributes = this.baseAttributes(session, step.turn, step.step);
			if (forced) attributes["observe.aborted"] = true;
			const { provider, model } = this.modelOf(state);
			if (this.config.metadata.model) {
				if (provider !== void 0) attributes.provider = provider;
				if (model !== void 0) attributes.model = model;
			}
			this.onSpan({
				kind: "step",
				sessionId: session.id,
				turn: step.turn,
				step: step.step,
				startUnixNano: step.startUnixNano,
				endUnixNano,
				attributes,
				status: "ok"
			});
		}
		this.emitContextGauge(session, state);
		state.step = void 0;
	}
	/** The context-pressure gauge from the optional token meter (contained). */
	emitContextGauge(session, state) {
		if (!this.config.metrics.contextTokens) return;
		const meter = this.tokenMeter();
		if (meter === void 0) return;
		try {
			const measurement = meter.measure(session);
			const attributes = {};
			const { provider, model } = this.modelOf(state);
			if (provider !== void 0) attributes.provider = provider;
			if (model !== void 0) attributes.model = model;
			attributes.baseline = measurement.baseline?.kind ?? "unknown";
			this.onMetric({
				name: "observe.context_tokens",
				kind: "gauge",
				unit: "tokens",
				value: measurement.totalTokens,
				attributes
			});
		} catch (error) {
			this.logger.warn(`session "${session.id}": token meter measurement failed: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	/** Token and cost counters for one LLM call. */
	emitUsageMetrics(provider, model, usage, cost) {
		if (this.config.metrics.tokens && provider !== void 0 && model !== void 0) {
			const kinds = [
				["input", usage.input],
				["output", usage.output],
				["cache_read", usage.cacheRead],
				["cache_write", usage.cacheWrite],
				["reasoning", usage.reasoning]
			];
			for (const [kind, value] of kinds) if (value > 0) this.onMetric({
				name: "observe.tokens",
				kind: "counter",
				unit: "tokens",
				value,
				attributes: {
					provider,
					model,
					kind
				}
			});
		}
		if (this.config.metrics.cost && cost !== void 0 && provider !== void 0 && model !== void 0) this.onMetric({
			name: "observe.cost",
			kind: "counter",
			unit: "USD",
			value: cost,
			attributes: {
				provider,
				model
			}
		});
	}
	/**
	* The sanitized prompt snapshot: the current session surface, whose node 0
	* is the rendered system prompt (`system/message`, host 0.1.5), plus the
	* legacy logged `header.system` when a 0.1.2-rc.1 runtime still stamps it.
	*/
	capturePrompt(session, header) {
		const parts = [];
		const legacySystem = header?.system;
		if (legacySystem !== void 0) parts.push(legacySystem);
		const derived = typeof session.deriveMessages === "function" ? session.deriveMessages() : void 0;
		if (derived !== void 0) for (const message of derived) parts.push(projectMessage(message));
		return sanitizeText(parts.join("\n"), this.config.sanitize.truncatePromptChars, this.config.sanitize);
	}
	/** The current provider/model attribution: request context first, then the logged header. */
	modelOf(state) {
		return {
			provider: state.context?.provider ?? state.header?.config.provider,
			model: state.context?.model ?? state.header?.config.model
		};
	}
	/** Common span attributes (sanitized and budgeted). */
	baseAttributes(session, turn, step) {
		const attributes = { turn };
		if (step !== void 0) attributes.step = step;
		if (this.config.metadata.sessionId) attributes["session.id"] = session.id;
		if (this.config.metadata.cwd && session.header.cwd !== void 0) attributes["session.cwd"] = this.attr(session.header.cwd);
		if (this.config.metadata.agentPreset && session.header.agentPreset !== void 0) attributes["agent.preset"] = this.attr(session.header.agentPreset);
		return attributes;
	}
	/** Sanitize and bound one attribute string. */
	attr(value) {
		return sanitizeText(value, this.config.sanitize.truncateAttributeChars, this.config.sanitize);
	}
};
// src/remote.ts
/**
* Build the `observe` Typert remote service as a Cordis plugin class.
* @param options - the runtime bindings.
* @returns the service plugin (mount with `ctx.plugin`).
*/
function observeRemotePlugin(options) {
	class ObserveRemoteService extends TypertRemoteService {
		/**
		* @param ctx - the mounting context.
		*/
		constructor(ctx) {
			super(ctx, "observe");
		}
		/** The read-only status snapshot (bound as `observe/status`). */
		status() {
			return options.getStatus();
		}
		/** The runtime kill switch (bound as `observe/setEnabled`). */
		setEnabled(request) {
			const value = request?.enabled;
			if (typeof value !== "boolean") throw new TypeError("observe.setEnabled requires { enabled: boolean }");
			options.setEnabled(value);
			return { enabled: options.getStatus().enabled };
		}
	}
	return ObserveRemoteService;
}
// src/index.ts
const name = "observe";
/** The durable offline buffer needs the host's storage-domain facility. */
const inject = ["storageDomain"];
/**
* Mount the exporter. The resolved config is validated first (fail loud);
* with `enabled: false` the plugin registers nothing and stays inert.
* @param ctx - the plugin context (host).
* @param config - raw plugin config.
* @returns resolution after the offline-buffer domain is open.
*/
async function apply(ctx, config = {}) {
	const resolved = resolveConfig(config);
	const logger = ctx.logger("observe");
	if (!resolved.enabled) {
		logger.info("disabled: enabled is false — no session data is captured or exported");
		return;
	}
	let enabled = true;
	const isEnabled = () => enabled;
	const otlpSink = resolved.otlp === void 0 ? void 0 : new OtlpSink(resolved.otlp, logger);
	const inspector = ctx.get("inspector");
	const publishInspector = (topic, payload) => {
		if (inspector === void 0 || typeof inspector.publish !== "function") return;
		try {
			inspector.publish(topic, payload);
		} catch {}
	};
	const recordMetric = (metric) => {
		if (!isEnabled()) return;
		otlpSink?.recordMetric(metric);
		publishInspector("observe.metric", metric);
	};
	let domain;
	let spool = new DroppingSpool();
	try {
		const opened = await ctx.storageDomain.open(observeDomainSpec);
		if (ctx.fiber.uid === null) {
			await opened.close();
			return;
		}
		domain = opened;
		spool = openSpool(opened, resolved.batch.maxBufferRecords, (count) => recordMetric({
			name: "observe.dropped",
			kind: "counter",
			unit: "records",
			value: count,
			attributes: { reason: "buffer_overflow" }
		}), (count) => {
			logger.warn(`spool: ${count} stored record(s) failed validation and were dropped`);
		});
	} catch (error) {
		logger.warn(`offline buffer unavailable (${error instanceof Error ? error.message : String(error)}); continuing without the durable spool — spilled records are dropped instead of persisted`);
	}
	const pipelines = [];
	if (otlpSink !== void 0) pipelines.push(new Pipeline({
		name: "otlp",
		sink: otlpSink,
		spool,
		batch: resolved.batch,
		retry: resolved.retry,
		logger,
		isEnabled,
		onMetric: recordMetric
	}));
	if (resolved.langfuse !== void 0) pipelines.push(new Pipeline({
		name: "langfuse",
		sink: new LangfuseSink(resolved.langfuse, logger),
		spool,
		batch: resolved.batch,
		retry: resolved.retry,
		logger,
		isEnabled,
		onMetric: recordMetric
	}));
	const onSpan = (span) => {
		const record = {
			kind: "span",
			span
		};
		for (const pipeline of pipelines) pipeline.push(record);
	};
	const collector = new Collector(resolved, () => ctx.get("tokenMeter"), onSpan, recordMetric, logger);
	ctx.effect(() => {
		const timers = [
			setInterval(() => {
				for (const pipeline of pipelines) pipeline.tick();
			}, resolved.batch.flushIntervalMs),
			setInterval(() => {
				for (const pipeline of pipelines) pipeline.drainSpool();
			}, resolved.batch.bufferRetryIntervalMs),
			...otlpSink === void 0 ? [] : [setInterval(() => {
				otlpSink.flushMetrics();
			}, resolved.batch.flushIntervalMs)]
		];
		const offEvent = ctx.on("session/event", (session, event) => {
			try {
				collector.handleEvent(session, event);
			} catch (error) {
				logger.warn(`session "${session.id}": event handling failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		});
		const offFlush = ctx.on("session/flush", () => {
			for (const pipeline of pipelines) pipeline.kick();
		});
		const offDisposed = ctx.on("session/disposed", (session) => {
			try {
				collector.handleSessionDisposed(session);
			} catch (error) {
				logger.warn(`session "${session.id}": disposal handling failed: ${error instanceof Error ? error.message : String(error)}`);
			}
			for (const pipeline of pipelines) pipeline.kick();
		});
		return async () => {
			for (const timer of timers) clearInterval(timer);
			offEvent();
			offFlush();
			offDisposed();
			await Promise.all(pipelines.map((pipeline) => pipeline.dispose()));
			await domain?.close();
		};
	});
	if (resolved.remote) {
		const depthOf = (backend) => pipelines.find((pipeline) => pipeline.name === backend)?.depth ?? 0;
		await ctx.plugin(observeRemotePlugin({
			getStatus: () => ({
				enabled,
				backends: {
					otlp: resolved.otlp !== void 0,
					langfuse: resolved.langfuse !== void 0
				},
				queueDepth: {
					otlp: depthOf("otlp"),
					langfuse: depthOf("langfuse")
				},
				spool: spool.counts()
			}),
			setEnabled: (value) => {
				enabled = value;
				logger.info(value ? "exporting re-enabled" : "exporting disabled (kill switch): new records are dropped until re-enabled");
				if (value) for (const pipeline of pipelines) pipeline.kick();
			}
		}));
	}
}
export { Config, REDACTED, VERSION, apply, inject, name, resolveConfig, sanitizeJson, sanitizeJsonText, sanitizeText, truncate };
