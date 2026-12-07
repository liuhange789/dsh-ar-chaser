import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply, name, inject } from '../src/index.js'

function mockCtx() {
  const commands = new Map()
  const tools = new Map()
  return {
    commands,
    tools,
    log() {},
    commandsApi: {
      register(definition) {
        commands.set(definition.name, definition)
        return () => commands.delete(definition.name)
      },
    },
    toolsApi: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
  }
}

test('plugin exposes DSH contract', () => {
  assert.equal(name, 'dsh-ar-chaser')
  assert.deepEqual([...inject], ['tools', 'commands', 'timer'])
})

test('apply registers commands and tools, and /ar-import works', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ar-chaser-host-'))
  try {
    const state = mockCtx()
    const ctx = { ...state, commands: state.commandsApi, tools: state.toolsApi }
    const dispose = apply(ctx, { dataDir: dir })
    assert.ok(state.commands.has('ar-import'))
    assert.ok(state.commands.has('ar-chase'))
    assert.ok(state.tools.has('ar_import_receivables'))
    assert.ok(state.tools.has('ar_chase_today'))

    const imported = await state.commands.get('ar-import').handler({
      rawInput: '华东建材|32000|2026-10-23|AR-001|张总|10 月货款',
      agent: { workspace: { path: dir } },
    })
    assert.equal(imported.kind, 'success')
    assert.match(imported.text, /新增 1/)

    const chased = await state.commands.get('ar-chase').handler({
      rawInput: 'wechat',
      agent: { workspace: { path: dir } },
    })
    assert.equal(chased.kind, 'success')
    assert.match(chased.text, /今天该催谁/)
    assert.match(chased.text, /微信：/)

    const listed = await state.tools.get('ar_list_receivables').execute({ status: 'open' }, {})
    assert.match(listed, /华东建材/)

    const paid = await state.tools.get('ar_mark_paid').execute({ invoice: 'AR-001', paidDate: '2026-11-01' }, {})
    assert.match(paid, /已登记回款/)

    assert.equal(typeof dispose, 'function')
    dispose()
    assert.equal(state.commands.size, 0)
    assert.equal(state.tools.size, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('invalid import returns a friendly error', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ar-chaser-host-'))
  try {
    const state = mockCtx()
    const ctx = { ...state, commands: state.commandsApi, tools: state.toolsApi }
    apply(ctx, { dataDir: dir })
    const result = await state.commands.get('ar-import').handler({ rawInput: '' })
    assert.equal(result.kind, 'success')
    assert.match(result.text, /应收导入格式/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
