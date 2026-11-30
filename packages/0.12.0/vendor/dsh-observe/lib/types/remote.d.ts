/**
 * The optional Typert remote surface: a small `observe` service exposing
 * `observe/status` and `observe/setEnabled` to settings pages and other
 * remote consumers. `setEnabled` is the runtime kill switch — it stops
 * (or resumes) exporting without unmounting the plugin. Mounted only when
 * `remote.enabled: true`; the service itself never exports data.
 *
 * **No `@Remote` method decorators**: the rc.2 typert loader binds the
 * `./typert` manifest invocations (src/typert.host.ts) to same-named public
 * methods, and decorator syntax breaks both the vitest transform pipeline
 * and the plain-Node build output (the dsh-mcp-panel precedent).
 *
 * @module dsh-observe/remote
 */
import type { Plugin } from '@deepseek-ai/cordis';
import type { ObserveStatus } from './wire.js';
/** Bindings the remote service reads from the runtime. */
export interface ObserveRemoteOptions {
    getStatus: () => ObserveStatus;
    setEnabled: (enabled: boolean) => void;
}
/**
 * Build the `observe` Typert remote service as a Cordis plugin class.
 * @param options - the runtime bindings.
 * @returns the service plugin (mount with `ctx.plugin`).
 */
export declare function observeRemotePlugin(options: ObserveRemoteOptions): Plugin;
//# sourceMappingURL=remote.d.ts.map