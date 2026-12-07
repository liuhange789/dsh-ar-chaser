import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ReceivableStore } from '../src/core/store.js'

async function withStore(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ar-chaser-'))
  try {
    const store = await new ReceivableStore(dir).load()
    await fn(store, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('upsert deduplicates by invoice number and persists JSON', async () => {
  await withStore(async (store) => {
    const first = await store.upsertInvoices([
      { customer: '华东建材', amount: 32000, dueDate: '2026-10-23', invoiceNo: 'AR-001' },
      { customer: '新客户', amount: 5000, dueDate: '2026-12-20' },
    ])
    assert.equal(first.added, 2)
    const second = await store.upsertInvoices([
      { customer: '华东建材', amount: 33000, dueDate: '2026-10-23', invoiceNo: 'AR-001' },
    ])
    assert.equal(second.updated, 1)
    assert.equal(store.allInvoices().length, 2)
    assert.equal(store.findInvoice('ar-001').amount, 33000)
    const reloaded = await new ReceivableStore(store.dataDir).load()
    assert.equal(reloaded.allInvoices().length, 2)
  })
})

test('markPaid records payment and updates behavior', async () => {
  await withStore(async (store) => {
    await store.upsertInvoices([
      { customer: '甲公司', amount: 10000, dueDate: '2026-11-01', invoiceNo: 'A-1' },
      { customer: '甲公司', amount: 20000, dueDate: '2026-11-20', invoiceNo: 'A-2' },
    ])
    const late = await store.markPaid('A-1', '2026-11-11')
    assert.equal(late.daysLate, 10)
    const early = await store.markPaid('A-2', '2026-11-18')
    assert.equal(early.daysLate, -2)
    const behavior = store.customerBehavior('甲公司')
    assert.equal(behavior.code, 'mixed')
    assert.equal(behavior.onTimeRate, 0.5)
    assert.equal(store.openInvoices().length, 0)
  })
})

test('invalid rows are skipped with reasons', async () => {
  await withStore(async (store) => {
    const result = await store.upsertInvoices([
      { customer: '', amount: 100, dueDate: '2026-12-01' },
      { customer: '甲', amount: 0, dueDate: '2026-12-01' },
      { customer: '甲', amount: 100, dueDate: '不是日期' },
    ])
    assert.equal(result.added, 0)
    assert.equal(result.skipped.length, 3)
  })
})

test('daily digest writes a dated markdown file', async () => {
  await withStore(async (store) => {
    const file = await store.writeDailyDigest('2026-12-07', '# 今天该催谁')
    assert.match(file, /daily[\\/]2026-12-07\.md$/)
    assert.equal(await readFile(file, 'utf8'), '# 今天该催谁')
  })
})
