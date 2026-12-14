import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyRow,
  formatHidden,
  inject,
  name,
  normalizeConfig,
  withinRoots,
} from '../lib/index.js'

/** A row whose cwd is gone, under the temporary root. */
const ORPHAN = { sessionId: 's-1', cwd: '/tmp/dsh-tidy-abc', agentAvailable: false }

/** A row whose cwd is present. */
const PRESENT = { sessionId: 's-2', cwd: '/tmp/dsh-tidy-live', agentAvailable: false }

/** A path that exists, for the injected existence test. */
const EXISTS = new Set(['/tmp/dsh-tidy-live', '/Users/me/work'])

/** The existence test used throughout. */
const exists = path => EXISTS.has(path)

/** Settings resolved against one fixed root. */
const SETTINGS = { tempRoots: ['/tmp'] }

test('the plugin is a namespace plugin the loader mounts by name', () => {
  assert.equal(name, 'orphan-session-hide')
  assert.deepEqual(inject, ['sessionController'])
})

test('defaults hide, report, and log at most five lines', () => {
  const settings = normalizeConfig()
  assert.equal(settings.mode, 'hide')
  assert.equal(settings.report, true)
  assert.equal(settings.maxLogged, 5)
  assert.ok(settings.tempRoots.length > 0)
})

test('an unrecognized mode reads as hide, not as off', () => {
  assert.equal(normalizeConfig({ mode: 'hdie' }).mode, 'hide')
  assert.equal(normalizeConfig({ mode: undefined }).mode, 'hide')
})

test('a bad maxLogged or an empty root list fails at load rather than disabling', () => {
  assert.throws(() => normalizeConfig({ maxLogged: -1 }), /maxLogged.*non-negative integer/)
  assert.throws(() => normalizeConfig({ maxLogged: 1.5 }), /maxLogged.*non-negative integer/)
  assert.throws(() => normalizeConfig({ tempRoots: [] }), /at least one root/)
  assert.throws(() => normalizeConfig({ tempRoots: [''] }), /non-empty strings/)
  assert.equal(normalizeConfig({ maxLogged: 0 }).maxLogged, 0)
})

test('a root matches itself and its children, not a name that merely starts the same', () => {
  assert.equal(withinRoots('/tmp', ['/tmp']), true)
  assert.equal(withinRoots('/tmp/dsh-run', ['/tmp']), true)
  // The boundary is the separator: /tmpfoo is a different directory.
  assert.equal(withinRoots('/tmpfoo/dsh-run', ['/tmp']), false)
  assert.equal(withinRoots('/var/tmp', ['/tmp']), false)
})

test('a gone cwd under a temporary root is an orphan', () => {
  assert.deepEqual(classifyRow(ORPHAN, SETTINGS.tempRoots, exists), { kind: 'orphan', cwd: '/tmp/dsh-tidy-abc' })
})

test('a present cwd is kept even under the temporary root', () => {
  assert.deepEqual(classifyRow(PRESENT, SETTINGS.tempRoots, exists), { kind: 'kept', reason: 'present' })
})

test('a row holding a live agent is never an orphan', () => {
  const live = { ...ORPHAN, agentAvailable: true }
  assert.deepEqual(classifyRow(live, SETTINGS.tempRoots, exists), { kind: 'kept', reason: 'live-agent' })
})

test('a gone cwd outside the temporary roots is kept, because an unmounted drive looks the same', () => {
  const external = { sessionId: 's-3', cwd: '/Volumes/Backup/work', agentAvailable: false }
  assert.deepEqual(classifyRow(external, SETTINGS.tempRoots, exists), { kind: 'kept', reason: 'outside-temp' })
})

test('a row without a cwd is kept', () => {
  for (const row of [{ sessionId: 's-4' }, { sessionId: 's-5', cwd: '' }]) {
    assert.deepEqual(classifyRow(row, SETTINGS.tempRoots, exists), { kind: 'kept', reason: 'no-cwd' })
  }
})

test('a row without agentAvailable is treated as not live', () => {
  const row = { sessionId: 's-6', cwd: '/tmp/dsh-tidy-gone' }
  assert.equal(classifyRow(row, SETTINGS.tempRoots, exists).kind, 'orphan')
})

test('the log line names the session and the directory that went away', () => {
  const line = formatHidden(ORPHAN, '/tmp/dsh-tidy-abc')
  assert.match(line, /hiding session s-1/)
  assert.match(line, /\/tmp\/dsh-tidy-abc no longer exists under a temporary root/)
})
