/**
 * The pre-send sanitization layer. Every string or JSON value that could
 * reach an observability backend passes through these pure functions before
 * it is queued, batched, or spooled: key-name redaction and pattern
 * redaction remove secrets and credentials, and per-surface character
 * budgets truncate bodies. Sanitization is pure and deterministic so a
 * replayed session log produces byte-identical exports.
 * @module dsh-observe/sanitize
 */
import type { ResolvedSanitize } from './config.js';
/** The placeholder replacing any redacted value. */
export declare const REDACTED = "[REDACTED]";
/**
 * Truncate text to a character budget, appending an ellipsis marker when
 * content is cut. A budget of zero yields the empty string.
 * @param text - the text to bound.
 * @param budget - maximum character count (marker included).
 * @returns the bounded text.
 */
export declare function truncate(text: string, budget: number): string;
/**
 * Apply pattern redaction to one text value: every match of every
 * configured pattern (built-in secret patterns plus the user patterns) is
 * replaced with {@link REDACTED}.
 * @param text - the text to scan.
 * @param policy - the resolved sanitization policy.
 * @returns the redacted text.
 */
export declare function redactText(text: string, policy: ResolvedSanitize): string;
/**
 * Split a key name into its words (snake_case, kebab-case, and camelCase
 * boundaries) for structural key redaction.
 * @param key - the raw key name.
 * @returns lowercase word tokens.
 */
export declare function tokenizeKey(key: string): string[];
/**
 * Whether a structural key name is redacted under the policy: any word
 * token matches one of the redaction key names.
 * @param key - the raw key name.
 * @param policy - the resolved sanitization policy.
 * @returns true when the key's value must be replaced.
 */
export declare function isRedactedKey(key: string, policy: ResolvedSanitize): boolean;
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
export declare function sanitizeJson(value: unknown, policy: ResolvedSanitize): unknown;
/**
 * Sanitize and bound one text body: pattern redaction first, then the
 * character budget.
 * @param text - the text to sanitize.
 * @param budget - character budget.
 * @param policy - the resolved sanitization policy.
 * @returns the sanitized, bounded text.
 */
export declare function sanitizeText(text: string, budget: number, policy: ResolvedSanitize): string;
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
export declare function sanitizeJsonText(value: string, budget: number, policy: ResolvedSanitize): string;
//# sourceMappingURL=sanitize.d.ts.map