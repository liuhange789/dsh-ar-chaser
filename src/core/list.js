import { classifyInvoice } from './chase.js'
import { formatMoney } from './money.js'

export function formatInvoiceList(store, options = {}) {
  const today = options.today instanceof Date ? options.today : new Date()
  const status = options.status ?? 'open'
  let invoices = store.allInvoices()
  if (status === 'open') invoices = invoices.filter((invoice) => invoice.status !== 'paid')
  if (status === 'paid') invoices = invoices.filter((invoice) => invoice.status === 'paid')
  if (invoices.length === 0) {
    return status === 'paid' ? '还没有已回款记录。' : '当前没有应收记录。先用 /ar-import 导入。'
  }
  const sorted = invoices.slice().sort((a, b) => {
    if (a.status !== b.status) return a.status === 'paid' ? 1 : -1
    return String(a.dueDate).localeCompare(String(b.dueDate))
  })
  const lines = [`应收清单（${status}）· 共 ${sorted.length} 笔`]
  for (const invoice of sorted) {
    const info = classifyInvoice(invoice, today)
    const statusText = invoice.status === 'paid' ? `已回款 ${invoice.paidAt ?? ''}` : info.label
    lines.push(
      `${invoice.customer} | ${invoice.invoiceNo} | ${formatMoney(invoice.amount)} | 到期 ${invoice.dueDate} | ${statusText}`,
    )
  }
  const open = store.openInvoices()
  const openAmount = open.reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0)
  lines.push('')
  lines.push(`未结清：${open.length} 笔，合计 ${formatMoney(openAmount)}。`)
  return lines.join('\n')
}
