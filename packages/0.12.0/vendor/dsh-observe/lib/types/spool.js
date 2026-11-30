/**
 * The bounded offline buffer: a storage-domain table holding sanitized
 * export batches that could not be delivered. Batches are written when the
 * in-memory queue overflows or after retries are exhausted, and drained on
 * a timer; the bound is a total record count, and pushing past it drops the
 * OLDEST records (reported through the drop callback so the OTLP backend
 * can count them). The buffer survives restarts: the domain reloads from
 * the host's storage backend.
 * @module dsh-observe/spool
 */
import { defineDomain } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';
import { isExportRecord } from "./model.js";
/** One stored batch: creation time plus sanitized export records. */
const spoolBatchSchema = z.object({
    createdAt: z.number().int().nonnegative(),
    records: z.array(z.unknown()),
});
/** The dsh-observe storage domain declaration. */
export const observeDomainSpec = defineDomain({
    name: 'observe',
    version: 1,
    tables: {
        spool: { valueSchema: spoolBatchSchema },
    },
});
/** A monotonic, zero-padded key for lexicographically ordered batches. */
function batchKey(backend, seq) {
    return `${backend}:${String(seq).padStart(16, '0')}`;
}
/**
 * The offline buffer over one storage-domain table. The domain itself is
 * opened and closed by the runtime; the spool only owns the table handle.
 */
export class Spool {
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
            if (match !== null && match[1] !== undefined) {
                this.nextSeq = Math.max(this.nextSeq, Number(match[1]) + 1);
            }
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
        if (records.length === 0)
            return;
        let kept = records;
        let dropped = 0;
        if (kept.length > this.maxBufferRecords) {
            dropped += kept.length - this.maxBufferRecords;
            kept = kept.slice(kept.length - this.maxBufferRecords);
        }
        while (this.bufferedRecords + kept.length > this.maxBufferRecords) {
            const oldest = this.ordered()[0];
            if (oldest === undefined)
                break;
            await this.table.delete(oldest[0]);
            this.bufferedRecords -= oldest[1].records.length;
            dropped += oldest[1].records.length;
        }
        const key = batchKey(backend, this.nextSeq);
        this.nextSeq += 1;
        await this.table.put(key, { createdAt: Date.now(), records: kept });
        this.bufferedRecords += kept.length;
        if (dropped > 0)
            this.onDropped(dropped);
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
            if (!key.startsWith(prefix))
                continue;
            const valid = [];
            for (const record of value.records) {
                if (isExportRecord(record))
                    valid.push(record);
            }
            if (valid.length !== value.records.length)
                this.onInvalid(value.records.length - valid.length);
            batches.push({ backend, key, createdAt: value.createdAt, records: valid });
            records.push(...valid);
            if (records.length >= maxRecords)
                break;
        }
        return { batches, records };
    }
    /**
     * Delete delivered batches.
     * @param batches - the batches that were exported successfully.
     * @returns resolution after every delete.
     */
    async remove(batches) {
        await Promise.all(batches.map(batch => this.table.delete(batch.key)));
        for (const batch of batches) {
            this.bufferedRecords -= batch.records.length;
        }
    }
    /**
     * Per-backend occupancy.
     * @returns batch and record counts per backend.
     */
    counts() {
        const counts = {
            otlp: { batches: 0, records: 0 },
            langfuse: { batches: 0, records: 0 },
        };
        for (const [key, value] of this.table.entries()) {
            const backend = key.startsWith('otlp:') ? 'otlp' : 'langfuse';
            counts[backend].batches += 1;
            counts[backend].records += value.records.length;
        }
        return counts;
    }
}
/**
 * Open the offline buffer over an already-opened domain.
 * @param domain - the opened `observe` domain.
 * @param maxBufferRecords - total record bound.
 * @param onDropped - drop callback (bound eviction).
 * @param onInvalid - invalid-record callback (durable-boundary validation).
 * @returns the spool handle.
 */
export function openSpool(domain, maxBufferRecords, onDropped, onInvalid) {
    return new Spool(domain.table('spool'), maxBufferRecords, onDropped, onInvalid);
}
/**
 * The offline buffer's degraded stand-in, used when the storage domain could
 * not be opened at mount (storageDomain is single-open per name, so a hot
 * reload racing the previous instance's close fails the second open).
 * Nothing is persisted and drains are no-ops; the runtime reports the
 * degradation once at mount and keeps exporting in memory.
 */
export class DroppingSpool {
    /** Records that would have been spilled into the durable buffer. */
    dropped = 0;
    /** Count the records the durable buffer would have held. */
    async push(_backend, records) {
        this.dropped += records.length;
    }
    /** Nothing is durable, so a drain always finds an empty buffer. */
    peek() {
        return { batches: [], records: [] };
    }
    /** No stored batches exist to delete. */
    async remove() { }
    /** Occupancy of a buffer that holds nothing. */
    counts() {
        return { otlp: { batches: 0, records: 0 }, langfuse: { batches: 0, records: 0 } };
    }
}
//# sourceMappingURL=spool.js.map