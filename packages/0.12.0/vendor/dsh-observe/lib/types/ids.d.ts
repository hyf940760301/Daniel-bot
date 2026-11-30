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
export declare function digest(parts: readonly (string | number)[], bytes: number): string;
/**
 * OTel trace id for one session turn (16 bytes, 32 hex chars).
 * @param sessionId - the session identity.
 * @param turn - the turn number.
 * @returns the trace id.
 */
export declare function otelTraceId(sessionId: string, turn: number): string;
/**
 * OTel span id for one span (8 bytes, 16 hex chars).
 * @param parts - the span's structural identity.
 * @returns the span id.
 */
export declare function otelSpanId(...parts: readonly (string | number)[]): string;
/**
 * Langfuse trace id for one session turn (32 hex chars).
 * @param sessionId - the session identity.
 * @param turn - the turn number.
 * @returns the trace id.
 */
export declare function langfuseTraceId(sessionId: string, turn: number): string;
/**
 * Langfuse observation or event id (32 hex chars).
 * @param parts - the observation's structural identity.
 * @returns the id.
 */
export declare function langfuseId(...parts: readonly (string | number)[]): string;
//# sourceMappingURL=ids.d.ts.map