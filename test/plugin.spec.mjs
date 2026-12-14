import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply, mountFilter, normalizeConfig } from '../lib/index.js'

/** Paths that exist in these tests. */
const EXISTS = new Set(['/tmp/live-run', '/Users/me/work'])

/** The existence test every mount uses. */
const exists = path => EXISTS.has(path)

/** Rows: one orphan, one live run, one user workspace, one live agent. */
const ROWS = [
  { sessionId: 'orphan', cwd: '/tmp/finished-run', agentAvailable: false },
  { sessionId: 'live-run', cwd: '/tmp/live-run', agentAvailable: false },
  { sessionId: 'workspace', cwd: '/Users/me/work', agentAvailable: false },
  { sessionId: 'agent', cwd: '/tmp/finished-run', agentAvailable: true },
]

/**
 * Rows for the tests that go through `apply()`, which uses the real
 * `existsSync`: one working directory that really is gone under the temp root,
 * one that really exists, and one outside every temp root.
 */
const REAL = tmpdir()
const REAL_ROWS = [
  { sessionId: 'real-orphan', cwd: join(REAL, 'dsh-gone-run'), agentAvailable: false },
  { sessionId: 'real-present', cwd: REAL, agentAvailable: false },
  { sessionId: 'real-workspace', cwd: '/Users/me/work', agentAvailable: false },
]

/**
 * A controller whose `list` lives on the prototype, like the real Session
 * controller: the plugin must shadow it as an own property.
 */
class FakeController {
  calls = []

  constructor(rows = ROWS) { this.rows = rows }

  async list(request, signal) {
    this.calls.push({ request, signal })
    return { items: this.rows, total: this.rows.length }
  }
}

/** A context that records log lines and keeps the disposer `effect` returns. */
function makeContext(controller) {
  const info = []
  const disposers = []
  return {
    ctx: {
      sessionController: controller,
      logger: { info: message => info.push(message) },
      effect: (factory) => {
        const dispose = factory()
        disposers.push(dispose)
        return dispose
      },
    },
    info,
    disposers,
  }
}

/** Mount on one fixed root. */
function mount(config = {}, observer = undefined) {
  const controller = new FakeController()
  const settings = normalizeConfig({ tempRoots: ['/tmp'], ...config })
  const dispose = mountFilter(controller, settings, observer, exists)
  return { controller, dispose, settings }
}

test('mode off mounts nothing at all', () => {
  const controller = new FakeController()
  const { ctx, disposers } = makeContext(controller)
  apply(ctx, { mode: 'off' })
  assert.equal(Object.hasOwn(controller, 'list'), false)
  assert.equal(disposers.length, 0)
})

test('a mounted filter shadows the prototype method with an own property', () => {
  const { controller } = mount()
  assert.equal(Object.hasOwn(controller, 'list'), true)
  assert.notEqual(controller.list, FakeController.prototype.list)
})

test('the finished background run leaves the list and everything else stays', async () => {
  const { controller } = mount()
  const value = await controller.list({}, new AbortController().signal)
  assert.deepEqual(value.items.map(row => row.sessionId), ['live-run', 'workspace', 'agent'])
  assert.equal(value.total, ROWS.length)
})

test('the filter keeps the rest of the list value as it was', async () => {
  const { controller } = mount()
  const value = await controller.list({})
  // `total` is produced by the core; this plugin removes rows, not the shape.
  assert.equal(value.total, ROWS.length)
  assert.equal(Array.isArray(value.items), true)
})

test('the request and the cancellation signal pass through untouched', async () => {
  const { controller } = mount()
  const request = { marker: 1 }
  const signal = new AbortController().signal
  await controller.list(request, signal)
  const [call] = controller.calls
  assert.equal(call.request, request)
  assert.equal(call.signal, signal)
})

test('report mode counts the row and returns the list unchanged', async () => {
  const seen = []
  const { controller } = mount({ mode: 'report' }, { onHidden: (row, cwd) => seen.push([row.sessionId, cwd]) })
  const value = await controller.list({})
  assert.deepEqual(seen, [['orphan', '/tmp/finished-run']])
  // Report mode is a measurement: the answer must be the one the core produced.
  assert.equal(value.items.length, ROWS.length)
})

test('a hidden row is reported once per read', async () => {
  const seen = []
  const { controller } = mount({}, { onHidden: row => seen.push(row.sessionId) })
  await controller.list({})
  assert.deepEqual(seen, ['orphan'])
})

test('a list with nothing to hide is returned as the very object the core produced', async () => {
  const fixed = { items: [ROWS[1]], total: 1 }
  const controller = new FakeController()
  controller.list = async () => fixed
  mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  // Identity, not equality: a read with nothing to remove must not be rewritten,
  // so nothing downstream can observe a difference this plugin made.
  assert.equal(await controller.list({}), fixed)
})

test('a list value without items is passed through without a rewrite', async () => {
  const controller = new FakeController()
  controller.list = async () => ({ items: undefined })
  mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  const value = await controller.list({})
  assert.equal(value.items, undefined)
})

test('the log line is emitted through the context logger', async () => {
  const controller = new FakeController(REAL_ROWS)
  const { ctx, info } = makeContext(controller)
  apply(ctx, { tempRoots: [REAL] })
  await controller.list({})
  assert.equal(info.length, 1)
  assert.match(info[0], /hiding session real-orphan/)
})

test('reporting off keeps the filter and drops the log line', async () => {
  const controller = new FakeController(REAL_ROWS)
  const { ctx, info } = makeContext(controller)
  apply(ctx, { tempRoots: [REAL], report: false })
  const value = await controller.list({})
  assert.equal(info.length, 0)
  assert.deepEqual(value.items.map(row => row.sessionId), ['real-present', 'real-workspace'])
})

test('maxLogged bounds how many lines one mount writes', async () => {
  const many = Array.from({ length: 4 }, (_, index) => ({
    sessionId: `orphan-${index}`, cwd: join(REAL, `dsh-gone-${index}`), agentAvailable: false,
  }))
  const controller = new FakeController()
  controller.list = async () => ({ items: many })
  const { ctx, info } = makeContext(controller)
  apply(ctx, { tempRoots: [REAL], maxLogged: 2 })
  const value = await controller.list({})
  assert.equal(info.length, 2)
  // Bounded logging must not bound the filter itself.
  assert.equal(value.items.length, 0)
})

test('a failure inside the core list is passed on rather than swallowed', async () => {
  const controller = new FakeController()
  controller.list = async () => { throw new Error('session/list-failed') }
  mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  await assert.rejects(() => controller.list({}), /session\/list-failed/)
})

test('disposal removes the own property and the prototype method answers again', async () => {
  const { controller, dispose } = mount()
  dispose()
  assert.equal(Object.hasOwn(controller, 'list'), false)
  const value = await controller.list({})
  assert.equal(value.items.length, ROWS.length)
})

test('a nested mount restores the outer wrapper instead of the prototype', async () => {
  const controller = new FakeController()
  const disposeOuter = mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  const outerWrapper = controller.list
  const disposeInner = mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  assert.notEqual(controller.list, outerWrapper)
  disposeInner()
  assert.equal(controller.list, outerWrapper)
  disposeOuter()
  assert.equal(Object.hasOwn(controller, 'list'), false)
})

test('a stale disposer cannot remove a wrapper installed after it', async () => {
  const controller = new FakeController()
  const disposeStale = mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  mountFilter(controller, normalizeConfig({ tempRoots: ['/tmp'] }), {}, exists)
  disposeStale()
  const value = await controller.list({})
  // The newer wrapper still owns the property, so the orphan is still hidden.
  assert.deepEqual(value.items.map(row => row.sessionId), ['live-run', 'workspace', 'agent'])
})

test('apply shadows the controller instance even when the context hands back a view', async () => {
  const controller = new FakeController()
  const view = { [Symbol.for('cordis.original')]: controller }
  const ctx = { sessionController: view, logger: { info: () => {} }, effect: () => {} }
  apply(ctx, { tempRoots: ['/tmp'] })
  assert.equal(Object.hasOwn(controller, 'list'), true)
  assert.equal(Object.hasOwn(view, 'list'), false)
})

test('apply registers its disposer through the context effect', () => {
  const controller = new FakeController()
  const { ctx, disposers } = makeContext(controller)
  apply(ctx, { tempRoots: ['/tmp'] })
  assert.equal(disposers.length, 1)
  disposers[0]()
  assert.equal(Object.hasOwn(controller, 'list'), false)
})

test('an unrecognized mode still filters', async () => {
  const controller = new FakeController(REAL_ROWS)
  const { ctx } = makeContext(controller)
  apply(ctx, { mode: 'hdie', tempRoots: [REAL] })
  const value = await controller.list({})
  assert.deepEqual(value.items.map(row => row.sessionId), ['real-present', 'real-workspace'])
})
