/**
 * Cost pricing: match a model's token usage against the configured pricing
 * table and compute the call cost. No prices are hardcoded — an empty table
 * simply means the cost metric stays silent for that model.
 * @module dsh-observe/pricing
 */
import type { PricingRule } from './config.js';
import type { TokenCounts } from './model.js';
/**
 * Compile a glob pattern (only `*` is special) to an anchored regular
 * expression.
 * @param pattern - the glob pattern over a model id.
 * @returns the compiled matcher.
 */
export declare function globToRegExp(pattern: string): RegExp;
/**
 * Find the first pricing rule matching the attribution: `provider` matches
 * exactly when set, `model` matches as a glob.
 * @param pricing - the configured pricing table, in priority order.
 * @param provider - the provider route id.
 * @param model - the model id.
 * @returns the first matching rule, or undefined.
 */
export declare function findPrice(pricing: readonly PricingRule[], provider: string, model: string): PricingRule | undefined;
/**
 * Compute the USD cost of one call under a matched rule. Cache-read and
 * cache-write traffic falls back to the input price when the rule does not
 * price them separately.
 * @param rule - the matched pricing rule.
 * @param usage - the normalized token counts.
 * @returns the cost in USD.
 */
export declare function costUsd(rule: PricingRule, usage: TokenCounts): number;
//# sourceMappingURL=pricing.d.ts.map