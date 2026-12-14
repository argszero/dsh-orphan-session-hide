/**
 * Keep background runs out of the web session list.
 *
 * A host application can drive DSH over ACP for internal work — a memory
 * upkeep run, a periodic check — with a temporary working directory that it
 * deletes when the run ends. The Session is persisted like any other, so it
 * appears in the web list as an "Ungrouped" chat whose title is the injected
 * prompt, and its recorded `cwd` is a directory that no longer exists, which is
 * also why it can never be grouped with anything.
 *
 * The Session list already hides delegated work by provenance: `ApiSessionList`
 * drops rows whose header origin is `subagent` or `side`
 * (`packages/api/session-controller/src/list.ts:183`). A background run driven
 * over ACP carries no origin at all, so that rule cannot see it.
 *
 * This plugin adds the one rule the list is missing, on the Remote `list`
 * method itself: a row whose working directory is gone *and* sat under a
 * temporary root is a finished background run, so the list stops offering it.
 *
 * The rule is deliberately narrow. A row is never hidden while it holds a live
 * Agent, and never hidden for a missing directory that is not under a
 * temporary root: an unmounted external drive and an ACP maintenance run look
 * identical to an existence check, and only one of them should disappear.
 *
 * @module @argszero/dsh-orphan-session-hide
 */
/** Cordis plugin name used by loader diagnostics. */
export declare const name = "orphan-session-hide";
/**
 * The Session list lives on the Remote controller; nothing can be filtered
 * without it.
 */
export declare const inject: string[];
/** What the loader entry may pass. */
export interface Config {
    /** `hide` drops the row from the list; `report` only counts it; `off` mounts nothing. */
    mode?: 'hide' | 'report' | 'off';
    /** Temporary roots a finished background run's cwd must sit under; defaults to the OS temp directory. */
    tempRoots?: readonly string[];
    /** Whether each hidden row gets a log line, bounded by `maxLogged`; defaults to `true`. */
    report?: boolean;
    /** Rows logged per mount before logging stops; defaults to `5`. */
    maxLogged?: number;
}
/** Resolved configuration. */
export interface Settings {
    readonly mode: 'hide' | 'report' | 'off';
    readonly tempRoots: readonly string[];
    readonly report: boolean;
    readonly maxLogged: number;
}
/** The slice of one list row this plugin reads. */
export interface ListRow {
    readonly sessionId: string;
    readonly cwd?: string;
    readonly agentAvailable?: boolean;
    readonly [field: string]: unknown;
}
/** What the verdict on one row was, and why. */
export type RowVerdict = {
    readonly kind: 'kept';
    readonly reason: 'no-cwd' | 'live-agent' | 'outside-temp' | 'present';
} | {
    readonly kind: 'orphan';
    readonly cwd: string;
};
/**
 * The temporary roots this deployment uses: the OS temp directory plus the
 * conventional spellings of it, deduplicated.
 * @returns absolute roots without a trailing separator.
 */
export declare function defaultTempRoots(): string[];
/**
 * Whether one path sits under one of the given roots.
 *
 * A prefix test alone would accept `/tmpfoo` for the root `/tmp`, so the
 * comparison requires the separator; the root itself counts as inside.
 * @param path - the path to test.
 * @param roots - absolute roots.
 * @returns true when the path is a root or nested beneath one.
 */
export declare function withinRoots(path: string, roots: readonly string[]): boolean;
/**
 * Decide what a list row is.
 *
 * A row is an orphan only when all three hold: it names a cwd, it holds no live
 * Agent, and that cwd is missing while sitting under a temporary root. Every
 * other shape is kept, including a missing cwd outside the temporary roots —
 * that is an unmounted drive far more often than it is a finished run.
 * @param row - one list row.
 * @param roots - temporary roots.
 * @param exists - path existence test, injectable for tests.
 * @returns the verdict and the reason for it.
 */
export declare function classifyRow(row: ListRow, roots: readonly string[], exists?: (path: string) => boolean): RowVerdict;
/** The line a deployment log carries for one hidden row. */
export declare function formatHidden(row: ListRow, cwd: string): string;
/**
 * Resolve configuration. An unrecognized mode reads as `hide`, not as `off`: a
 * typo should not quietly stop the filter.
 * @param config - what the loader entry passed.
 * @returns the resolved settings.
 */
export declare function normalizeConfig(config?: Config): Settings;
/** What a mount reports through. */
export interface Observer {
    onHidden?: (row: ListRow, cwd: string) => void;
}
/** The slice of the controller this plugin wraps. */
export interface ListController {
    list(request: unknown, signal?: AbortSignal): Promise<unknown>;
}
/**
 * Install the filter on one Session controller.
 *
 * The wrapper is an own property of the service instance, so the gateway's
 * `Reflect.get(callReceiver, implementation)` reaches it whatever view
 * resolved the service. Disposal restores the previous state: the inherited
 * prototype method when there was no own property, and the previous own value
 * when an outer mount had installed one.
 * @param controller - the Session controller instance.
 * @param settings - resolved configuration.
 * @param observer - receives one call per hidden row.
 * @param exists - path existence test, injectable for tests.
 * @returns the disposer that restores the controller.
 */
export declare function mountFilter(controller: ListController, settings: Settings, observer?: Observer, exists?: (path: string) => boolean): () => void;
/**
 * Install the filter for as long as this plugin is mounted.
 * @param ctx - the plugin context.
 * @param config - what the loader entry passed.
 */
export declare function apply(ctx: Context, config?: Config): void;
/** The Cordis context slice this plugin uses. */
interface Context {
    sessionController: unknown;
    logger: {
        info(message: string): void;
    };
    effect(factory: () => () => void): unknown;
}
export {};
//# sourceMappingURL=index.d.ts.map