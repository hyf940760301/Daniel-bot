import { z } from "zod";
// src/wire.ts
/**
* The `observe` Remote wire vocabulary: the status snapshot and the kill
* switch result, their zod v4 strict schemas, and the invocation descriptors
* shared by the host `./typert` manifest. One canonical source keeps the two
* Typert faces from drifting apart.
* @module dsh-observe/wire
*/
/** Strict wire schema for {@link ObserveStatus} (zod v4). */
const OBSERVE_STATUS_SCHEMA = z.object({
	enabled: z.boolean(),
	backends: z.object({
		otlp: z.boolean(),
		langfuse: z.boolean()
	}),
	queueDepth: z.object({
		otlp: z.number().int(),
		langfuse: z.number().int()
	}),
	spool: z.object({
		otlp: z.object({
			batches: z.number().int(),
			records: z.number().int()
		}),
		langfuse: z.object({
			batches: z.number().int(),
			records: z.number().int()
		})
	})
});
/** Strict wire schema for {@link ObserveSetEnabledResult} (zod v4). */
const OBSERVE_SET_ENABLED_RESULT_SCHEMA = z.object({ enabled: z.boolean() });
/** JSON codec for the setEnabled argument. */
const SET_ENABLED_ARGS_CODEC = z.object({ enabled: z.boolean() });
/**
* Strict wire codec carrying BOTH published and checkout faces: the `schema`
* field feeds the npm-published 0.1.5-rc.2 line, `create` feeds the checkout
* 0.1.6-alpha.1+ line (the loader materializes the schema lazily on first
* use). Built through a variable, so neither typecheck ruler flags the other
* face's field as excess.
*/
function strictWire(typeSymbol, schema) {
	return Object.freeze({
		mode: "strict",
		typeSymbol,
		schema,
		create: () => schema
	});
}
/** The `observe/status` invocation descriptor: the read-only status snapshot. */
const OBSERVE_STATUS_DESCRIPTOR = Object.freeze({
	id: "dsh-observe#observe/status",
	service: "dsh-observe",
	namespace: "observe",
	method: "status",
	invocation: Object.freeze({ kind: "direct" }),
	parameters: Object.freeze([]),
	result: strictWire("dsh-observe/types#ObserveStatus", OBSERVE_STATUS_SCHEMA),
	sourceLocation: Object.freeze({
		file: "src/wire.ts",
		line: 1,
		column: 1
	})
});
/** The `observe/setEnabled` invocation descriptor: the runtime kill switch. */
const OBSERVE_SET_ENABLED_DESCRIPTOR = Object.freeze({
	id: "dsh-observe#observe/setEnabled",
	service: "dsh-observe",
	namespace: "observe",
	method: "setEnabled",
	invocation: Object.freeze({ kind: "direct" }),
	parameters: Object.freeze([Object.freeze({
		name: "request",
		wire: "request",
		source: "json",
		codec: strictWire("dsh-observe/types#ObserveSetEnabledArgs", SET_ENABLED_ARGS_CODEC)
	})]),
	result: strictWire("dsh-observe/types#ObserveSetEnabledResult", OBSERVE_SET_ENABLED_RESULT_SCHEMA),
	sourceLocation: Object.freeze({
		file: "src/wire.ts",
		line: 1,
		column: 1
	})
});
/** The canonical invocation list both Typert faces register. */
const OBSERVE_INVOCATIONS = Object.freeze([OBSERVE_STATUS_DESCRIPTOR, OBSERVE_SET_ENABLED_DESCRIPTOR]);
// src/typert.host.ts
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
const TYPERT = Object.freeze({
	package: "dsh-observe",
	face: "host",
	schemas: Object.freeze([]),
	invocations: OBSERVE_INVOCATIONS,
	model: Object.freeze({
		services: Object.freeze([]),
		events: Object.freeze([]),
		objects: Object.freeze([])
	})
});
export { TYPERT };
