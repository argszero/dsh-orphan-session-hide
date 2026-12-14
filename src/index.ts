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

import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { sep } from 'node:path'

import type {} from '@deepseek-ai/cordis'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'orphan-session-hide'

/**
 * The Session list lives on the Remote controller; nothing can be filtered
 * without it.
 */
export const inject = ['sessionController']

/** How many hidden rows are logged before logging stops for this mount. */
const DEFAULT_MAX_LOGGED = 5

/** What the loader entry may pass. */
export interface Config {
  /** `hide` drops the row from the list; `report` only counts it; `off` mounts nothing. */
  mode?: 'hide' | 'report' | 'off'
  /** Temporary roots a finished background run's cwd must sit under; defaults to the OS temp directory. */
  tempRoots?: readonly string[]
  /** Whether each hidden row gets a log line, bounded by `maxLogged`; defaults to `true`. */
  report?: boolean
  /** Rows logged per mount before logging stops; defaults to `5`. */
  maxLogged?: number
}

/** Resolved configuration. */
export interface Settings {
  readonly mode: 'hide' | 'report' | 'off'
  readonly tempRoots: readonly string[]
  readonly report: boolean
  readonly maxLogged: number
}

/** The slice of one list row this plugin reads. */
export interface ListRow {
  readonly sessionId: string
  readonly cwd?: string
  readonly agentAvailable?: boolean
  readonly [field: string]: unknown
}

/** What the verdict on one row was, and why. */
export type RowVerdict =
  | { readonly kind: 'kept'; readonly reason: 'no-cwd' | 'live-agent' | 'outside-temp' | 'present' }
  | { readonly kind: 'orphan'; readonly cwd: string }

/**
 * The temporary roots this deployment uses: the OS temp directory plus the
 * conventional spellings of it, deduplicated.
 * @returns absolute roots without a trailing separator.
 */
export function defaultTempRoots(): string[] {
  const roots = [tmpdir(), '/tmp', '/private/tmp', process.env['TEMP'], process.env['TMP']]
  const out: string[] = []
  for (const root of roots) {
    if (typeof root !== 'string' || root.length === 0) continue
    const trimmed = root.length > 1 && root.endsWith(sep) ? root.slice(0, -1) : root
    if (!out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

/**
 * Whether one path sits under one of the given roots.
 *
 * A prefix test alone would accept `/tmpfoo` for the root `/tmp`, so the
 * comparison requires the separator; the root itself counts as inside.
 * @param path - the path to test.
 * @param roots - absolute roots.
 * @returns true when the path is a root or nested beneath one.
 */
export function withinRoots(path: string, roots: readonly string[]): boolean {
  for (const root of roots) {
    if (path === root) return true
    if (path.startsWith(root.endsWith(sep) ? root : root + sep)) return true
  }
  return false
}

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
export function classifyRow(
  row: ListRow,
  roots: readonly string[],
  exists: (path: string) => boolean = existsSync,
): RowVerdict {
  const cwd = row.cwd
  if (typeof cwd !== 'string' || cwd.length === 0) return { kind: 'kept', reason: 'no-cwd' }
  if (row.agentAvailable === true) return { kind: 'kept', reason: 'live-agent' }
  if (!withinRoots(cwd, roots)) return { kind: 'kept', reason: 'outside-temp' }
  if (exists(cwd)) return { kind: 'kept', reason: 'present' }
  return { kind: 'orphan', cwd }
}

/** The line a deployment log carries for one hidden row. */
export function formatHidden(row: ListRow, cwd: string): string {
  return `orphan-session-hide: hiding session ${row.sessionId}`
    + ` (its working directory ${cwd} no longer exists under a temporary root)`
}

/**
 * Resolve configuration. An unrecognized mode reads as `hide`, not as `off`: a
 * typo should not quietly stop the filter.
 * @param config - what the loader entry passed.
 * @returns the resolved settings.
 */
export function normalizeConfig(config: Config = {}): Settings {
  const mode = config.mode === 'report' || config.mode === 'off' ? config.mode : 'hide'
  const maxLogged = config.maxLogged ?? DEFAULT_MAX_LOGGED
  if (config.maxLogged !== undefined && (!Number.isSafeInteger(maxLogged) || maxLogged < 0)) {
    throw new Error(`orphan-session-hide: \`maxLogged\` must be a non-negative integer, got ${String(config.maxLogged)}`)
  }
  const roots = config.tempRoots ?? defaultTempRoots()
  if (roots.length === 0) {
    throw new Error('orphan-session-hide: `tempRoots` must name at least one root')
  }
  for (const root of roots) {
    if (typeof root !== 'string' || root.length === 0) {
      throw new Error(`orphan-session-hide: \`tempRoots\` entries must be non-empty strings, got ${String(root)}`)
    }
  }
  return { mode, tempRoots: roots, report: config.report ?? true, maxLogged }
}

/** What a mount reports through. */
export interface Observer {
  onHidden?: (row: ListRow, cwd: string) => void
}

/** The slice of the controller this plugin wraps. */
export interface ListController {
  list(request: unknown, signal?: AbortSignal): Promise<unknown>
}

/** A list value shaped like the Remote one. */
interface ListValue {
  readonly items?: readonly ListRow[]
  readonly [field: string]: unknown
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
export function mountFilter(
  controller: ListController,
  settings: Settings,
  observer: Observer = {},
  exists: (path: string) => boolean = existsSync,
): () => void {
  const original = controller.list
  const hadOwn = Object.hasOwn(controller, 'list')
  const previous = hadOwn ? original : undefined

  const wrapper = async function list(this: unknown, request: unknown, signal?: AbortSignal): Promise<unknown> {
    const value = await original.call(controller, request, signal) as ListValue | undefined
    const items = value?.items
    if (!Array.isArray(items)) return value
    const kept: ListRow[] = []
    for (const row of items) {
      const verdict = classifyRow(row, settings.tempRoots, exists)
      if (verdict.kind === 'kept') {
        kept.push(row)
        continue
      }
      observer.onHidden?.(row, verdict.cwd)
      // Report mode measures without changing the answer, so the row stays.
      if (settings.mode === 'report') kept.push(row)
    }
    if (kept.length === items.length && settings.mode !== 'report') return value
    return { ...value, items: kept }
  }

  Object.defineProperty(controller, 'list', {
    value: wrapper,
    writable: true,
    configurable: true,
    enumerable: false,
  })

  return () => {
    // Only this mount's own wrapper is removed. Identity is the test, not a mark
    // on the function: every wrapper this plugin installs would carry the same
    // mark, so a mark cannot tell an outer mount's wrapper from this one, and a
    // stale disposer would delete the newer wrapper and drop the filter.
    if (controller.list !== wrapper) return
    if (hadOwn && previous !== undefined) {
      Object.defineProperty(controller, 'list', {
        value: previous,
        writable: true,
        configurable: true,
        enumerable: false,
      })
      return
    }
    delete (controller as Partial<ListController>).list
  }
}

/**
 * Install the filter for as long as this plugin is mounted.
 * @param ctx - the plugin context.
 * @param config - what the loader entry passed.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const settings = normalizeConfig(config)
  if (settings.mode === 'off') return
  const view = (ctx as unknown as { sessionController: ListController }).sessionController
  // A traced view rebinds `ctx` and the services it touches; the method has to be
  // shadowed on the instance every view resolves to.
  const controller = (view as unknown as { [key: symbol]: ListController | undefined })[Symbol.for('cordis.original')] ?? view
  let logged = 0
  const dispose = mountFilter(controller, settings, {
    onHidden: (row, cwd) => {
      if (!settings.report || logged >= settings.maxLogged) return
      logged += 1
      ctx.logger.info(formatHidden(row, cwd))
    },
  })
  // `effect` registers the returned disposer against this fiber, so unmounting the
  // plugin restores the controller instead of leaving a wrapper behind.
  ctx.effect(() => dispose)
}

/** The Cordis context slice this plugin uses. */
interface Context {
  sessionController: unknown
  logger: { info(message: string): void }
  effect(factory: () => () => void): unknown
}
