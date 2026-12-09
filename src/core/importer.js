import { readFile, stat } from 'node:fs/promises'
import { normalizeHeader, parseCsv, pickAlias, rowsToObjects } from './csv.js'
import { parseMoney } from './money.js'
import { resolveUserPath } from './paths.js'

/** Decode a CSV buffer: UTF-8 first, then GBK (Excel on Chinese Windows). */
function decodeText(buffer) {
  const utf8 = buffer.toString('utf8')
  if (!utf8.includes('\uFFFD')) return utf8
  try {
    return new TextDecoder('gbk').decode(buffer)
  } catch {
    return utf8
  }
}

const ALIASES = {
  customer: ['客户', '客户名称', '公司', '公司名称', 'customer', 'client', '往来单位'],
  amount: ['金额', '应收金额', '货款', '应收', 'amount', 'receivable', '应收款'],
  dueDate: ['到期日', '到期日期', '应收到期日', 'due', 'due_date', 'duedate', '付款到期日'],
  issueDate: ['开票日', '开票日期', '交易日期', 'issue', 'issue_date', 'date'],
  invoiceNo: ['单据号', '单号', '发票号', '合同号', 'invoice', 'invoice_no', 'id', '业务单号'],
  contact: ['联系人', '对接人', '负责人', 'contact', 'contact_name'],
  note: ['备注', '说明', 'note', 'remark', 'memo'],
  status: ['状态', 'status'],
}

function positional(cells) {
  return {
    customer: String(cells[0] ?? '').trim(),
    amount: parseMoney(cells[1]),
    dueDate: String(cells[2] ?? '').trim(),
    invoiceNo: String(cells[3] ?? '').trim(),
    contact: String(cells[4] ?? '').trim(),
    note: String(cells[5] ?? '').trim(),
  }
}

export function parseRecordsFromText(text) {
  const source = String(text ?? '').trim()
  if (!source) return []
  if (source.startsWith('[') || source.startsWith('{')) {
    const parsed = JSON.parse(source)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list.map((item) => ({
      customer: item.customer ?? item['客户'] ?? '',
      amount: parseMoney(item.amount ?? item['金额'] ?? ''),
      dueDate: item.dueDate ?? item['到期日'] ?? '',
      invoiceNo: item.invoiceNo ?? item['单据号'] ?? '',
      contact: item.contact ?? item['联系人'] ?? '',
      issueDate: item.issueDate ?? item['开票日'] ?? '',
      note: item.note ?? item['备注'] ?? '',
      status: item.status ?? item['状态'] ?? '',
    }))
  }

  if (source.includes('|') || source.includes('｜')) {
    return source
      .split(/\r?\n|;/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/[|｜]/).map((cell) => cell.trim()))
      .map((cells) => positional(cells))
  }

  const rows = parseCsv(source)
  if (rows.length === 0) return []
  const objects = rowsToObjects(rows)
  const headerCells = rows[0].map((cell) => String(cell).trim())
  const headerSet = new Set(headerCells.map(normalizeHeader))
  const looksLikeHeader = [ALIASES.customer, ALIASES.amount, ALIASES.dueDate, ALIASES.invoiceNo, ALIASES.contact]
    .some((aliases) => aliases.some((alias) => headerSet.has(normalizeHeader(alias))))
  if (looksLikeHeader) {
    if (rows.length < 2) {
      throw new Error(`CSV 只有表头（${headerCells.join('、')}），没有数据行。请至少填一行应收。`)
    }
    const missing = [
      ['客户', ALIASES.customer],
      ['金额', ALIASES.amount],
      ['到期日', ALIASES.dueDate],
    ].filter(([, aliases]) => !pickAlias(objects[0], aliases)).map(([label]) => label)
    if (missing.length) {
      throw new Error(
        `CSV 缺少必要列：${missing.join('、')}。当前表头：${headerCells.join('、')}。`
          + '需要的列名可以是：客户/客户名称、金额/应收金额、到期日/付款到期日。',
      )
    }
    return objects.map((object) => ({
      customer: pickAlias(object, ALIASES.customer),
      amount: parseMoney(pickAlias(object, ALIASES.amount)),
      dueDate: pickAlias(object, ALIASES.dueDate),
      invoiceNo: pickAlias(object, ALIASES.invoiceNo),
      contact: pickAlias(object, ALIASES.contact),
      issueDate: pickAlias(object, ALIASES.issueDate),
      note: pickAlias(object, ALIASES.note),
      status: pickAlias(object, ALIASES.status),
    }))
  }
  return rows.map((cells) => positional(cells))
}

export async function readImportSource(source, baseDir = process.cwd()) {
  let text = String(source ?? '').trim()
  if (!text) throw new Error('没有提供应收数据。请传 CSV 文件路径，或用「客户|金额|到期日|单号」格式手工录入。')
  // Strip quotes pasted by Windows "copy as path" and trailing whitespace.
  if (/^["'].*["']$/.test(text)) text = text.slice(1, -1).trim()
  const candidate = resolveUserPath(text, baseDir)
  // Inline CSV contains commas and slashes (收/支, 2026/11/20), so only treat a
  // single-line, comma-free value as a path.
  const looksLikePath = /^[A-Za-z]:[\\/]/.test(text)
    || /^~?[\\/]/.test(text)
    || (!/[\r\n]/.test(text) && !text.includes(',') && (/[\\]/.test(text) || /\.(csv|tsv|txt)$/i.test(text)))
  let info = null
  try {
    info = await stat(candidate)
  } catch (error) {
    if (looksLikePath) {
      const detail = error && error.code === 'ENOENT' ? '文件不存在' : `无法读取文件（${error?.code ?? '未知错误'}）`
      throw new Error(`${detail}：${candidate}\n请检查路径是否写错，或直接把数据粘贴进来（客户|金额|到期日|单号）。`)
    }
  }
  if (info) {
    if (info.isDirectory()) throw new Error(`这是一个文件夹，不是 CSV 文件：${candidate}`)
    if (info.isFile()) {
      const content = decodeText(await readFile(candidate))
      return { records: parseRecordsFromText(content), sourceType: 'csv', file: candidate }
    }
  }
  return { records: parseRecordsFromText(text), sourceType: 'inline', file: null }
}

export function importHelp() {
  return [
    '应收导入格式：',
    '  /ar-import D:\\账目\\应收.csv',
    '  /ar-import 华东建材|32000|2026-12-20|AR-001|张总|10 月货款',
    '',
    'CSV 至少需要：客户、金额、到期日。可选：单据号、联系人、开票日、备注。',
    '也支持直接粘贴多行，一行一笔。',
  ].join('\n')
}
