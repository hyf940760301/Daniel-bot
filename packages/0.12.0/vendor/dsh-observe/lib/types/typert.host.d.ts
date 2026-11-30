/**
 * The hand-written Typert HOST manifest for `dsh-observe`, exported as
 * `./typert` so the harness's typert-loader registers the `observe` status /
 * kill-switch invocations automatically when this plugin mounts. Same shape
 * as a generator output (validated by the loader): package face, empty model
 * and schemas, and the canonical invocation list from `src/wire.ts`.
 *
 * @module dsh-observe/typert
 */
/** Host Typert manifest (validated by `@deepseek-ai/dsh-typert-loader`). */
export declare const TYPERT: Readonly<{
    package: "dsh-observe";
    face: "host";
    schemas: readonly never[];
    invocations: readonly (Readonly<{
        readonly id: "dsh-observe#observe/status";
        readonly service: "dsh-observe";
        readonly namespace: "observe";
        readonly method: "status";
        readonly invocation: Readonly<{
            kind: "direct";
        }>;
        readonly parameters: readonly never[];
        readonly result: Readonly<{
            create: () => import("zod").ZodObject<{
                enabled: import("zod").ZodBoolean;
                backends: import("zod").ZodObject<{
                    otlp: import("zod").ZodBoolean;
                    langfuse: import("zod").ZodBoolean;
                }, import("zod/v4/core").$strip>;
                queueDepth: import("zod").ZodObject<{
                    otlp: import("zod").ZodNumber;
                    langfuse: import("zod").ZodNumber;
                }, import("zod/v4/core").$strip>;
                spool: import("zod").ZodObject<{
                    otlp: import("zod").ZodObject<{
                        batches: import("zod").ZodNumber;
                        records: import("zod").ZodNumber;
                    }, import("zod/v4/core").$strip>;
                    langfuse: import("zod").ZodObject<{
                        batches: import("zod").ZodNumber;
                        records: import("zod").ZodNumber;
                    }, import("zod/v4/core").$strip>;
                }, import("zod/v4/core").$strip>;
            }, import("zod/v4/core").$strip>;
            mode: "strict";
            typeSymbol: string;
            schema: import("zod").ZodObject<{
                enabled: import("zod").ZodBoolean;
                backends: import("zod").ZodObject<{
                    otlp: import("zod").ZodBoolean;
                    langfuse: import("zod").ZodBoolean;
                }, import("zod/v4/core").$strip>;
                queueDepth: import("zod").ZodObject<{
                    otlp: import("zod").ZodNumber;
                    langfuse: import("zod").ZodNumber;
                }, import("zod/v4/core").$strip>;
                spool: import("zod").ZodObject<{
                    otlp: import("zod").ZodObject<{
                        batches: import("zod").ZodNumber;
                        records: import("zod").ZodNumber;
                    }, import("zod/v4/core").$strip>;
                    langfuse: import("zod").ZodObject<{
                        batches: import("zod").ZodNumber;
                        records: import("zod").ZodNumber;
                    }, import("zod/v4/core").$strip>;
                }, import("zod/v4/core").$strip>;
            }, import("zod/v4/core").$strip>;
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
                create: () => import("zod").ZodObject<{
                    enabled: import("zod").ZodBoolean;
                }, import("zod/v4/core").$strip>;
                mode: "strict";
                typeSymbol: string;
                schema: import("zod").ZodObject<{
                    enabled: import("zod").ZodBoolean;
                }, import("zod/v4/core").$strip>;
            }>;
        }>[];
        readonly result: Readonly<{
            create: () => import("zod").ZodObject<{
                enabled: import("zod").ZodBoolean;
            }, import("zod/v4/core").$strip>;
            mode: "strict";
            typeSymbol: string;
            schema: import("zod").ZodObject<{
                enabled: import("zod").ZodBoolean;
            }, import("zod/v4/core").$strip>;
        }>;
        readonly sourceLocation: Readonly<{
            file: "src/wire.ts";
            line: 1;
            column: 1;
        }>;
    }>)[];
    model: Readonly<{
        services: readonly never[];
        events: readonly never[];
        objects: readonly never[];
    }>;
}>;
//# sourceMappingURL=typert.host.d.ts.map