import path from 'node:path'
import { readJson, writeJsonAtomic, writeTextAtomic } from './jsonStore.js'
import { daysBetween, formatDate, parseDate } from './dates.js'
import { formatMoney, parseMoney } from './money.js'

const EMPTY = { version: 1, invoices: [], payments: [] }

export function behaviorLabel(payments) {
  if (!Array.isArray(payments) || payments.length === 0) {
    return { code: 'unknown', label: '无历史回款', onTimeRate: null, avgDelayDays: null }
  }
  let onTime = 0
  let totalDelay = 0
  for (const payment of payments) {
    const late = Number(payment.daysLate)
    if (!Number.isFinite(late)) continue
    if (late <= 0) onTime += 1
    totalDelay += Math.max(0, late)
  }
  const count = payments.length
  const onTimeRate = count > 0 ? onTime / count : null
  const avgDelayDays = count > 0 ? totalDelay / count : null
  let code = 'mixed'
  if (onTimeRate !== null && onTimeRate >= 0.8) code = 'good'
  else if (onTimeRate !== null && onTimeRate < 0.4) code = 'slow'
  const label = code === 'good' ? '历史付款较准时' : code === 'slow' ? '历史付款偏慢' : '历史有拖延'
  return { code, label, onTimeRate, avgDelayDays }
}

export class ReceivableStore {
  constructor(dataDir) {
    this.dataDir = dataDir
    this.file = path.join(dataDir, 'receivables.json')
    this.data = { version: 1, invoices: [], payments: [] }
  }

  async load() {
    const loaded = await readJson(this.file, EMPTY)
    this.data = {
      version: 1,
      invoices: Array.isArray(loaded?.invoices) ? loaded.invoices.slice() : [],
      payments: Array.isArray(loaded?.payments) ? loaded.payments.slice() : [],
    }
    return this
  }

  async save() {
    await writeJsonAtomic(this.file, this.data)
  }

  allInvoices() {
    return this.data.invoices.slice()
  }

  openInvoices() {
    return this.data.invoices.filter((invoice) => invoice.status !== 'paid')
  }

  findInvoice(key) {
    const needle = String(key ?? '').trim().toLowerCase()
    if (!needle) return null
    return (
      this.data.invoices.find((invoice) => String(invoice.invoiceNo).toLowerCase() === needle) ||
      this.data.invoices.find((invoice) => String(invoice.id).toLowerCase() === needle) ||
      null
    )
  }

  /** Insert or update invoices keyed by invoiceNo (fallback: customer+dueDate+amount). */
  async upsertInvoices(rows) {
    let added = 0
    let updated = 0
    const skipped = []
    let sequence = this.data.invoices.length
    const byNo = new Map(this.data.invoices.map((invoice) => [String(invoice.invoiceNo).toLowerCase(), invoice]))
    const batchSeen = new Set()
    for (const row of rows) {
      const amount = Number(row.amount)
      const dueDate = parseDate(row.dueDate)
      if (!Number.isFinite(amount) || amount <= 0) {
        skipped.push({ row, reason: '金额无效' })
        continue
      }
      if (!dueDate) {
        skipped.push({ row, reason: '到期日无法识别' })
        continue
      }
      const customer = String(row.customer ?? '').trim()
      if (!customer) {
        skipped.push({ row, reason: '客户为空' })
        continue
      }
      let invoiceNo = String(row.invoiceNo ?? '').trim()
      if (!invoiceNo) {
        do {
          sequence += 1
          invoiceNo = `AR-${String(sequence).padStart(4, '0')}`
        } while (byNo.has(invoiceNo.toLowerCase()) || batchSeen.has(invoiceNo.toLowerCase()))
      }
      const key = invoiceNo.toLowerCase()
      // Duplicate numbers inside one file usually mean two different bills got
      // the same number. Keep the first and report the rest instead of silently
      // overwriting the earlier row.
      if (batchSeen.has(key)) {
        skipped.push({ row, reason: `单号重复：${invoiceNo}` })
        continue
      }
      batchSeen.add(key)
      const existing = byNo.get(key)
      const next = {
        id: existing?.id ?? `inv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        invoiceNo,
        customer,
        contact: String(row.contact ?? '').trim(),
        amount,
        issueDate: formatDate(parseDate(row.issueDate) ?? new Date()),
        dueDate: formatDate(dueDate),
        note: String(row.note ?? '').trim(),
        status: row.status === 'paid' ? 'paid' : existing?.status === 'paid' ? 'paid' : 'open',
        paidAt: existing?.paidAt ?? null,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      if (existing) {
        Object.assign(existing, next)
        updated += 1
      } else {
        this.data.invoices.push(next)
        byNo.set(key, next)
        added += 1
        sequence = Math.max(sequence, this.data.invoices.length)
      }
    }
    await this.save()
    return { added, updated, skipped }
  }

  async markPaid(key, paidDate = new Date()) {
    const invoice = this.findInvoice(key)
    if (!invoice) return null
    const paid = parseDate(paidDate) ?? new Date()
    invoice.status = 'paid'
    invoice.paidAt = formatDate(paid)
    invoice.updatedAt = new Date().toISOString()
    const due = parseDate(invoice.dueDate)
    const daysLate = due ? daysBetween(due, paid) : 0
    this.data.payments = this.data.payments.filter((payment) => payment.invoiceId !== invoice.id)
    this.data.payments.push({
      invoiceId: invoice.id,
      invoiceNo: invoice.invoiceNo,
      customer: invoice.customer,
      amount: invoice.amount,
      dueDate: invoice.dueDate,
      paidDate: formatDate(paid),
      daysLate,
    })
    await this.save()
    return { invoice, daysLate }
  }

  customerBehavior(customer) {
    const payments = this.data.payments.filter((payment) => payment.customer === customer)
    return behaviorLabel(payments)
  }

  async writeDailyDigest(dateText, text) {
    const file = path.join(this.dataDir, 'daily', `${dateText}.md`)
    await writeTextAtomic(file, text)
    return file
  }

  stats() {
    const open = this.openInvoices()
    const total = open.reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0)
    return { openCount: open.length, openAmount: total, totalCount: this.data.invoices.length }
  }
}

export function coerceInvoiceRows(records) {
  return records.map((record) => ({
    customer: record.customer ?? record['客户'] ?? '',
    amount: parseMoney(record.amount ?? record['金额'] ?? ''),
    dueDate: record.dueDate ?? record['到期日'] ?? '',
    invoiceNo: record.invoiceNo ?? record['单据号'] ?? '',
    contact: record.contact ?? record['联系人'] ?? '',
    issueDate: record.issueDate ?? record['开票日'] ?? '',
    note: record.note ?? record['备注'] ?? '',
    status: record.status ?? record['状态'] ?? '',
  }))
}

export { formatMoney }
