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
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain';
import { z } from 'zod';
import type { BackendName, ExportRecord } from './model.js';
/** One stored batch: creation time plus sanitized export records. */
declare const spoolBatchSchema: z.ZodObject<{
    createdAt: z.ZodNumber;
    records: z.ZodArray<z.ZodUnknown>;
}, z.core.$strip>;
/** The durable record type validated by the domain on load. */
export type SpoolBatchValue = z.infer<typeof spoolBatchSchema>;
/** The dsh-observe storage domain declaration. */
export declare const observeDomainSpec: {
    name: string;
    version: number;
    tables: {
        spool: {
            valueSchema: z.ZodObject<{
                createdAt: z.ZodNumber;
                records: z.ZodArray<z.ZodUnknown>;
            }, z.core.$strip>;
        };
    };
};
/** Domain spec type for the spool table. */
export type ObserveDomainSpec = typeof observeDomainSpec;
/** One batch read back from the spool, validated record-wise. */
export interface SpoolBatch {
    backend: BackendName;
    key: string;
    createdAt: number;
    records: ExportRecord[];
}
/** Per-backend occupancy snapshot for status surfaces. */
export interface SpoolCounts {
    batches: number;
    records: number;
}
/**
 * The offline-buffer surface the delivery pipeline depends on. Declared
 * structurally so a mount without durable storage can substitute
 * {@link DroppingSpool} instead of pretending to hold the real spool.
 */
export interface SpoolSurface {
    push(backend: BackendName, records: ExportRecord[]): Promise<void>;
    peek(backend: BackendName, maxRecords: number): {
        batches: SpoolBatch[];
        records: ExportRecord[];
    };
    remove(batches: readonly SpoolBatch[]): Promise<void>;
    counts(): Record<BackendName, SpoolCounts>;
}
/**
 * The offline buffer over one storage-domain table. The domain itself is
 * opened and closed by the runtime; the spool only owns the table handle.
 */
export declare class Spool implements SpoolSurface {
    private readonly table;
    private readonly maxBufferRecords;
    private readonly onDropped;
    private readonly onInvalid;
    private nextSeq;
    private bufferedRecords;
    /**
     * @param table - the domain `spool` table handle.
     * @param maxBufferRecords - total record bound across all backends.
     * @param onDropped - receives the count of records dropped by bound eviction.
     * @param onInvalid - receives the count of stored records rejected by validation.
     */
    constructor(table: KvTable<string, SpoolBatchValue>, maxBufferRecords: number, onDropped: (count: number) => void, onInvalid: (count: number) => void);
    /** All batches in chronological write order (createdAt, then key). */
    private ordered;
    /**
     * Spill one batch into the buffer, enforcing the record bound: when the
     * batch alone exceeds the bound only its newest records are kept, and
     * otherwise the oldest stored batches are evicted until it fits. Drops
     * are reported through {@link onDropped}.
     * @param backend - the owning backend.
     * @param records - sanitized records to persist.
     * @returns resolution after the write and any evictions.
     */
    push(backend: BackendName, records: ExportRecord[]): Promise<void>;
    /**
     * Read the oldest batches of one backend, up to a record budget. Stored
     * records that fail {@link isExportRecord} are dropped from the returned
     * set (and reported through {@link onInvalid}) but stay on disk until a
     * later `remove` deletes their batch.
     * @param backend - the backend to read.
     * @param maxRecords - record budget for one drain cycle.
     * @returns the batches (fully consumed, delete as a unit) and their records.
     */
    peek(backend: BackendName, maxRecords: number): {
        batches: SpoolBatch[];
        records: ExportRecord[];
    };
    /**
     * Delete delivered batches.
     * @param batches - the batches that were exported successfully.
     * @returns resolution after every delete.
     */
    remove(batches: readonly SpoolBatch[]): Promise<void>;
    /**
     * Per-backend occupancy.
     * @returns batch and record counts per backend.
     */
    counts(): Record<BackendName, SpoolCounts>;
}
/**
 * Open the offline buffer over an already-opened domain.
 * @param domain - the opened `observe` domain.
 * @param maxBufferRecords - total record bound.
 * @param onDropped - drop callback (bound eviction).
 * @param onInvalid - invalid-record callback (durable-boundary validation).
 * @returns the spool handle.
 */
export declare function openSpool(domain: Domain<ObserveDomainSpec>, maxBufferRecords: number, onDropped: (count: number) => void, onInvalid: (count: number) => void): Spool;
/**
 * The offline buffer's degraded stand-in, used when the storage domain could
 * not be opened at mount (storageDomain is single-open per name, so a hot
 * reload racing the previous instance's close fails the second open).
 * Nothing is persisted and drains are no-ops; the runtime reports the
 * degradation once at mount and keeps exporting in memory.
 */
export declare class DroppingSpool implements SpoolSurface {
    /** Records that would have been spilled into the durable buffer. */
    dropped: number;
    /** Count the records the durable buffer would have held. */
    push(_backend: BackendName, records: ExportRecord[]): Promise<void>;
    /** Nothing is durable, so a drain always finds an empty buffer. */
    peek(): {
        batches: SpoolBatch[];
        records: ExportRecord[];
    };
    /** No stored batches exist to delete. */
    remove(): Promise<void>;
    /** Occupancy of a buffer that holds nothing. */
    counts(): Record<BackendName, SpoolCounts>;
}
export {};
//# sourceMappingURL=spool.d.ts.map