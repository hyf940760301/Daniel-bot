/**
 * The `observe` Remote wire vocabulary: the status snapshot and the kill
 * switch result, their zod v4 strict schemas, and the invocation descriptors
 * shared by the host `./typert` manifest. One canonical source keeps the two
 * Typert faces from drifting apart.
 * @module dsh-observe/wire
 */
import { z } from 'zod';
import type { SpoolCounts } from './spool.js';
/** The status payload returned by `observe/status`. */
export interface ObserveStatus {
    /** The runtime kill switch state. */
    enabled: boolean;
    /** Which backends are configured (not whether they are reachable). */
    backends: {
        otlp: boolean;
        langfuse: boolean;
    };
    /** Queued + retry-pending records per backend. */
    queueDepth: {
        otlp: number;
        langfuse: number;
    };
    /** Durable offline-buffer occupancy per backend. */
    spool: Record<'otlp' | 'langfuse', SpoolCounts>;
}
/** Strict wire schema for {@link ObserveStatus} (zod v4). */
export declare const OBSERVE_STATUS_SCHEMA: z.ZodObject<{
    enabled: z.ZodBoolean;
    backends: z.ZodObject<{
        otlp: z.ZodBoolean;
        langfuse: z.ZodBoolean;
    }, z.core.$strip>;
    queueDepth: z.ZodObject<{
        otlp: z.ZodNumber;
        langfuse: z.ZodNumber;
    }, z.core.$strip>;
    spool: z.ZodObject<{
        otlp: z.ZodObject<{
            batches: z.ZodNumber;
            records: z.ZodNumber;
        }, z.core.$strip>;
        langfuse: z.ZodObject<{
            batches: z.ZodNumber;
            records: z.ZodNumber;
        }, z.core.$strip>;
    }, z.core.$strip>;
}, z.core.$strip>;
/** The result of `observe/setEnabled`: the kill switch state after the write. */
export interface ObserveSetEnabledResult {
    /** The runtime kill switch state after the change. */
    enabled: boolean;
}
/** Strict wire schema for {@link ObserveSetEnabledResult} (zod v4). */
export declare const OBSERVE_SET_ENABLED_RESULT_SCHEMA: z.ZodObject<{
    enabled: z.ZodBoolean;
}, z.core.$strip>;
/** The `observe/status` invocation descriptor: the read-only status snapshot. */
export declare const OBSERVE_STATUS_DESCRIPTOR: Readonly<{
    readonly id: "dsh-observe#observe/status";
    readonly service: "dsh-observe";
    readonly namespace: "observe";
    readonly method: "status";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly never[];
    readonly result: Readonly<{
        create: () => z.ZodObject<{
            enabled: z.ZodBoolean;
            backends: z.ZodObject<{
                otlp: z.ZodBoolean;
                langfuse: z.ZodBoolean;
            }, z.core.$strip>;
            queueDepth: z.ZodObject<{
                otlp: z.ZodNumber;
                langfuse: z.ZodNumber;
            }, z.core.$strip>;
            spool: z.ZodObject<{
                otlp: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
                langfuse: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
            }, z.core.$strip>;
        }, z.core.$strip>;
        mode: "strict";
        typeSymbol: string;
        schema: z.ZodObject<{
            enabled: z.ZodBoolean;
            backends: z.ZodObject<{
                otlp: z.ZodBoolean;
                langfuse: z.ZodBoolean;
            }, z.core.$strip>;
            queueDepth: z.ZodObject<{
                otlp: z.ZodNumber;
                langfuse: z.ZodNumber;
            }, z.core.$strip>;
            spool: z.ZodObject<{
                otlp: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
                langfuse: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
            }, z.core.$strip>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/** The `observe/setEnabled` invocation descriptor: the runtime kill switch. */
export declare const OBSERVE_SET_ENABLED_DESCRIPTOR: Readonly<{
    readonly id: "dsh-observe#observe/setEnabled";
    readonly service: "dsh-observe";
    readonly namespace: "observe";
    readonly method: "setEnabled";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            create: () => z.ZodObject<{
                enabled: z.ZodBoolean;
            }, z.core.$strip>;
            mode: "strict";
            typeSymbol: string;
            schema: z.ZodObject<{
                enabled: z.ZodBoolean;
            }, z.core.$strip>;
        }>;
    }>[];
    readonly result: Readonly<{
        create: () => z.ZodObject<{
            enabled: z.ZodBoolean;
        }, z.core.$strip>;
        mode: "strict";
        typeSymbol: string;
        schema: z.ZodObject<{
            enabled: z.ZodBoolean;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>;
/** The canonical invocation list both Typert faces register. */
export declare const OBSERVE_INVOCATIONS: readonly (Readonly<{
    readonly id: "dsh-observe#observe/status";
    readonly service: "dsh-observe";
    readonly namespace: "observe";
    readonly method: "status";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly never[];
    readonly result: Readonly<{
        create: () => z.ZodObject<{
            enabled: z.ZodBoolean;
            backends: z.ZodObject<{
                otlp: z.ZodBoolean;
                langfuse: z.ZodBoolean;
            }, z.core.$strip>;
            queueDepth: z.ZodObject<{
                otlp: z.ZodNumber;
                langfuse: z.ZodNumber;
            }, z.core.$strip>;
            spool: z.ZodObject<{
                otlp: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
                langfuse: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
            }, z.core.$strip>;
        }, z.core.$strip>;
        mode: "strict";
        typeSymbol: string;
        schema: z.ZodObject<{
            enabled: z.ZodBoolean;
            backends: z.ZodObject<{
                otlp: z.ZodBoolean;
                langfuse: z.ZodBoolean;
            }, z.core.$strip>;
            queueDepth: z.ZodObject<{
                otlp: z.ZodNumber;
                langfuse: z.ZodNumber;
            }, z.core.$strip>;
            spool: z.ZodObject<{
                otlp: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
                langfuse: z.ZodObject<{
                    batches: z.ZodNumber;
                    records: z.ZodNumber;
                }, z.core.$strip>;
            }, z.core.$strip>;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}> | Readonly<{
    readonly id: "dsh-observe#observe/setEnabled";
    readonly service: "dsh-observe";
    readonly namespace: "observe";
    readonly method: "setEnabled";
    readonly invocation: Readonly<{
        kind: "direct";
    }>;
    readonly parameters: readonly Readonly<{
        name: string;
        wire: string;
        source: "json";
        codec: Readonly<{
            create: () => z.ZodObject<{
                enabled: z.ZodBoolean;
            }, z.core.$strip>;
            mode: "strict";
            typeSymbol: string;
            schema: z.ZodObject<{
                enabled: z.ZodBoolean;
            }, z.core.$strip>;
        }>;
    }>[];
    readonly result: Readonly<{
        create: () => z.ZodObject<{
            enabled: z.ZodBoolean;
        }, z.core.$strip>;
        mode: "strict";
        typeSymbol: string;
        schema: z.ZodObject<{
            enabled: z.ZodBoolean;
        }, z.core.$strip>;
    }>;
    readonly sourceLocation: Readonly<{
        file: "src/wire.ts";
        line: 1;
        column: 1;
    }>;
}>)[];
//# sourceMappingURL=wire.d.ts.map