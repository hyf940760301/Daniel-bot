/**
 * Owned JSON record model shared by both export backends. Everything here
 * is plain data, already sanitized, and fully detached from live harness
 * objects — records are the only thing that ever crosses the plugin's
 * process boundary, so no Cordis/Session reference can leak into a payload.
 * @module dsh-observe/model
 */
/**
 * Validate a value read back from the durable spool: it must look like an
 * export record. The spool is a durable boundary, so hostile or hand-edited
 * values are rejected here instead of reaching a sink.
 * @param value - the stored value.
 * @returns true when the value is an {@link ExportRecord}.
 */
export function isExportRecord(value) {
    if (typeof value !== 'object' || value === null)
        return false;
    const record = value;
    if (record.kind === 'span')
        return typeof record.span === 'object' && record.span !== null;
    if (record.kind === 'metric')
        return typeof record.metric === 'object' && record.metric !== null;
    return false;
}
//# sourceMappingURL=model.js.map