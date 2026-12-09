import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseRecordsFromText, readImportSource } from '../src/core/importer.js'
import { parseMoney } from '../src/core/money.js'
import { parseDate, formatDate } from '../src/core/dates.js'
import { classifyInvoice } from '../src/core/chase.js'
import { ReceivableStore } from '../src/core/store.js'
import { apply } from '../src/index.js'

async function tempDir() {
  return mkdtemp(path.join(os.tmpdir(), 'ar-chaser-edge-'))
}

test('empty CSV and empty input are rejected with a readable message', async () => {
  const dir = await tempDir()
  try {
    await assert.rejects(() => readImportSource('', dir), /没有提供应收数据/)
    await writeFile(path.join(dir, 'empty.csv'), '', 'utf8')
    const result = await readImportSource(path.join(dir, 'empty.csv'), dir)
    assert.deepEqual(result.records, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CSV with only a header reports that there are no data rows', async () => {
  const dir = await tempDir()
  try {
    const file = path.join(dir, 'header-only.csv')
    await writeFile(file, '客户,金额,到期日\n', 'utf8')
    await assert.rejects(() => readImportSource(file, dir), /只有表头/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('CSV missing the amount column names the missing column', async () => {
  const dir = await tempDir()
  try {
    const file = path.join(dir, 'no-amount.csv')
    await writeFile(file, '客户,到期日\n甲,2026-12-01\n', 'utf8')
    await assert.rejects(() => readImportSource(file, dir), /缺少必要列：金额/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('money handles Chinese units, prefixes and negatives', () => {
  assert.equal(parseMoney('3.2万元'), 32000)
  assert.equal(parseMoney('人民币 1.5万'), 15000)
  assert.equal(parseMoney('RMB 1,200.50'), 1200.5)
  assert.equal(parseMoney('2千'), 2000)
  assert.equal(parseMoney('2k'), 2000)
  assert.equal(parseMoney('(1,000)元'), -1000)
  assert.ok(Number.isNaN(parseMoney('不是金额')))
})

test('cross-month aging counts calendar days correctly', () => {
  const invoice = { dueDate: '2026-01-31' }
  const info = classifyInvoice(invoice, new Date(2026, 2, 1))
  assert.equal(info.overdueDays, 29)
  assert.equal(info.stage, 'green')
  const feb = classifyInvoice({ dueDate: '2026-02-28' }, new Date(2026, 2, 1))
  assert.equal(feb.overdueDays, 1)
})

test('date-time strings keep the written calendar day instead of shifting by timezone', () => {
  assert.equal(formatDate(parseDate('2026-12-07T23:30:00Z')), '2026-12-07')
  assert.equal(formatDate(parseDate('2026-12-07 23:30')), '2026-12-07')
  const late = new Date(2026, 11, 7, 23, 59, 59)
  assert.equal(formatDate(late), '2026-12-07')
})

test('duplicate invoice numbers in one file keep the first row and report the duplicate', async () => {
  const dir = await tempDir()
  try {
    const store = await new ReceivableStore(dir).load()
    const result = await store.upsertInvoices([
      { customer: '甲', amount: 100, dueDate: '2026-12-01', invoiceNo: 'A-1' },
      { customer: '乙', amount: 200, dueDate: '2026-12-02', invoiceNo: 'A-1' },
    ])
    assert.equal(result.added, 1)
    assert.equal(result.updated, 0)
    assert.equal(result.skipped.length, 1)
    assert.match(result.skipped[0].reason, /单号重复/)
    assert.equal(store.allInvoices().length, 1)
    assert.equal(store.findInvoice('A-1').customer, '甲')
    // Re-importing the same invoice number still updates the existing record.
    const again = await store.upsertInvoices([{ customer: '甲', amount: 150, dueDate: '2026-12-01', invoiceNo: 'A-1' }])
    assert.equal(again.updated, 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('auto-generated invoice numbers never collide with explicit ones', async () => {
  const dir = await tempDir()
  try {
    const store = await new ReceivableStore(dir).load()
    await store.upsertInvoices([{ customer: '甲', amount: 100, dueDate: '2026-12-01', invoiceNo: 'AR-0001' }])
    const result = await store.upsertInvoices([{ customer: '乙', amount: 100, dueDate: '2026-12-01' }])
    assert.equal(result.added, 1)
    assert.notEqual(store.allInvoices()[1].invoiceNo, 'AR-0001')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('large CSV imports without quadratic slowdown and keeps every row', async () => {
  const rows = ['客户,金额,到期日,单号']
  for (let i = 0; i < 5000; i += 1) rows.push(`客户${i},${100 + i},2026-12-20,INV-${i}`)
  const records = parseRecordsFromText(rows.join('\n'))
  assert.equal(records.length, 5000)
  const dir = await tempDir()
  try {
    const store = await new ReceivableStore(dir).load()
    const started = Date.now()
    const result = await store.upsertInvoices(records)
    const elapsed = Date.now() - started
    assert.equal(result.added, 5000)
    assert.equal(store.allInvoices().length, 5000)
    assert.ok(elapsed < 5000, `upsert took ${elapsed}ms`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('Windows paths with Chinese names work, including quoted paths and GBK files', async () => {
  const dir = await tempDir()
  try {
    const file = path.join(dir, '2026年 应收 账单.csv')
    await writeFile(file, '客户,金额,到期日\n华东建材,3.2万,2026-12-20\n', 'utf8')
    assert.equal((await readImportSource(file, dir)).records.length, 1)
    assert.equal((await readImportSource(`"${file}"`, dir)).records.length, 1)

    const gbk = Buffer.from([
      0xbf, 0xcd, 0xbb, 0xa7, 0x2c, 0xbd, 0xf0, 0xb6, 0xee, 0x2c, 0xb5, 0xbd, 0xc6, 0xda, 0xc8, 0xd5, 0x0a,
      0xbc, 0xd7, 0x2c, 0x31, 0x30, 0x30, 0x2c, 0x32, 0x30, 0x32, 0x36, 0x2d, 0x31, 0x32, 0x2d, 0x30, 0x31, 0x0a,
    ])
    const gbkFile = path.join(dir, 'gbk.csv')
    await writeFile(gbkFile, gbk)
    const decoded = await readImportSource(gbkFile, dir)
    assert.equal(decoded.records[0].customer, '甲')
    assert.equal(decoded.records[0].amount, 100)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a missing CSV path is reported instead of being parsed as inline text', async () => {
  const dir = await tempDir()
  try {
    await assert.rejects(
      () => readImportSource('D:\\不存在的目录\\应收.csv', dir),
      /文件不存在/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('commands give friendly errors for bad paid dates and Chinese channel aliases', async () => {
  const dir = await tempDir()
  try {
    const commands = new Map()
    const ctx = {
      log() {},
      commands: { register: (definition) => { commands.set(definition.name, definition); return () => {} } },
      tools: { register: () => () => {} },
    }
    apply(ctx, { dataDir: dir })
    await commands.get('ar-import').handler({ rawInput: '甲|100|2026-12-01|A-1' })
    const bad = await commands.get('ar-paid').handler({ rawInput: 'A-1 昨天下午' })
    assert.equal(bad.kind, 'error')
    assert.match(bad.text, /回款日期无法识别/)
    const chased = await commands.get('ar-chase').handler({ rawInput: '微信' })
    assert.equal(chased.kind, 'success')
    assert.match(chased.text, /微信：/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
