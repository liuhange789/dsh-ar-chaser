import { buildChaseReport, writeDigest } from '../core/chase.js'
import { parseDate } from '../core/dates.js'
import { importHelp, readImportSource } from '../core/importer.js'
import { formatInvoiceList } from '../core/list.js'
import { formatMoney } from '../core/money.js'
import { resolveDataDir } from '../core/paths.js'
import { ReceivableStore } from '../core/store.js'

export const name = 'dsh-ar-chaser'
export const inject = ['tools', 'commands', 'timer']

const CHANNELS = new Set(['all', 'wechat', 'sms', 'email'])
const CHANNEL_ALIASES = { 微信: 'wechat', 短信: 'sms', 邮件: 'email', 全部: 'all' }

function tool(ctx, definition) {
  return ctx.tools.register({
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args, exec) {
      return definition.execute(args ?? {}, exec)
    },
  })
}

function command(ctx, definition) {
  if (!ctx.commands || typeof ctx.commands.register !== 'function') return () => {}
  return ctx.commands.register({
    name: definition.name,
    description: definition.description,
    input: definition.input ? { hint: definition.input } : undefined,
    async handler(invocation) {
      try {
        const text = await definition.handler(String(invocation?.rawInput ?? ''), invocation)
        return { kind: 'success', text }
      } catch (error) {
        return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
      }
    },
  })
}

function workspaceOf(invocation) {
  return invocation?.agent?.workspace?.path ?? invocation?.agent?.cwd ?? process.cwd()
}

export function apply(ctx, config = {}) {
  const dataDir = resolveDataDir('dsh-ar-chaser', config.dataDir)
  const store = new ReceivableStore(dataDir)
  const ready = store.load().catch((error) => {
    ctx.log?.('error', `ar-chaser 读取数据失败：${error.message}`)
    return store
  })
  const disposers = []

  const importSource = async (source, baseDir) => {
    await ready
    const { records, sourceType, file } = await readImportSource(source, baseDir)
    if (records.length === 0) throw new Error('没有解析到任何应收记录。' + importHelp())
    const result = await store.upsertInvoices(records)
    if (result.added + result.updated === 0) {
      const reason = result.skipped[0]?.reason ?? '没有可导入的数据行'
      throw new Error(`没有导入任何应收记录：${reason}。请检查客户名、金额和到期日是否正确。`)
    }
    const total = records.reduce((sum, record) => sum + Number(record.amount || 0), 0)
    const lines = [
      `已导入 ${result.added + result.updated} 笔应收（新增 ${result.added}，更新 ${result.updated}），合计 ${formatMoney(total)}。`,
    ]
    if (file) lines.push(`来源文件：${file}`)
    if (sourceType === 'inline') lines.push('来源：手工录入')
    if (result.skipped.length) {
      lines.push(`跳过 ${result.skipped.length} 行（未写入）：`)
      for (const skipped of result.skipped.slice(0, 8)) {
        lines.push(`- ${skipped.reason}：${JSON.stringify(skipped.row).slice(0, 160)}`)
      }
    }
    lines.push('下一步：/ar-chase 看今天该催谁。')
    return lines.join('\n')
  }

  let lastDigestDate = ''
  const refreshDaily = async (force = false) => {
    const report = buildChaseReport(store, { channel: 'all' })
    const hour = new Date().getHours()
    const due = report.items.length > 0
    if (due && (force || (report.today !== lastDigestDate && hour >= Number(config.remindHour ?? 9)))) {
      try {
        await writeDigest(store, report)
        lastDigestDate = report.today
      } catch (error) {
        ctx.log?.('warn', `ar-chaser 写入当日提醒失败：${error.message}`)
      }
    }
    return report
  }

  const chase = async (rawInput, invocation) => {
    await ready
    const tokens = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean)
    let channel = config.defaultChannel && CHANNELS.has(config.defaultChannel) ? config.defaultChannel : 'all'
    const first = CHANNEL_ALIASES[tokens[0]] ?? tokens[0]
    if (tokens.length && CHANNELS.has(first)) {
      channel = first
      tokens.shift()
    }
    const customer = tokens.join(' ').trim()
    const report = buildChaseReport(store, { channel, customer })
    try {
      await writeDigest(store, report)
    } catch (error) {
      ctx.log?.('warn', `ar-chaser 写入当日提醒失败：${error.message}`)
    }
    return report.text
  }

  disposers.push(command(ctx, {
    name: 'ar-import',
    description: '导入应收明细（CSV 文件路径，或「客户|金额|到期日|单号」手工录入）',
    input: 'CSV 路径或 客户|金额|到期日|单号|联系人|备注',
    handler: async (rawInput, invocation) => {
      if (!rawInput.trim()) return importHelp()
      return importSource(rawInput, workspaceOf(invocation))
    },
  }))

  disposers.push(command(ctx, {
    name: 'ar-chase',
    description: '看今天该催谁：按账龄分级并生成微信/短信/邮件话术',
    input: '[wechat|sms|email|all] [客户名]',
    handler: chase,
  }))

  disposers.push(command(ctx, {
    name: 'ar-list',
    description: '列出应收清单（open / paid / all）',
    input: 'open 或 paid 或 all',
    handler: async (rawInput) => {
      await ready
      const status = ['open', 'paid', 'all'].includes(rawInput.trim()) ? rawInput.trim() : 'open'
      return formatInvoiceList(store, { status })
    },
  }))

  disposers.push(command(ctx, {
    name: 'ar-paid',
    description: '登记某笔应收已回款，用于修正客户历史付款行为',
    input: '单号 [回款日期]',
    handler: async (rawInput) => {
      await ready
      const [invoiceNo, paidDate] = rawInput.trim().split(/\s+/)
      if (!invoiceNo) throw new Error('用法：/ar-paid <单号> [YYYY-MM-DD]')
      if (paidDate && !parseDate(paidDate)) {
        throw new Error(`回款日期无法识别：${paidDate}。请用 2026-12-07 这样的格式。`)
      }
      const result = await store.markPaid(invoiceNo, paidDate ?? new Date())
      if (!result) throw new Error(`没有找到单号：${invoiceNo}`)
      return `已登记回款：${result.invoice.customer} ${result.invoice.invoiceNo} ${formatMoney(result.invoice.amount)}，回款日 ${result.invoice.paidAt}（相对到期日 ${result.daysLate > 0 ? `晚 ${result.daysLate} 天` : '未逾期'}）。`
    },
  }))

  if (ctx.tools && typeof ctx.tools.register === 'function') {
    disposers.push(tool(ctx, {
      name: 'ar_import_receivables',
      description: '导入应收账款明细。source 可以是 CSV 绝对路径，或「客户|金额|到期日|单号|联系人|备注」多行文本，或 JSON 数组。金额支持 3.2万/32000元。不要替客户做付款决定。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          source: { type: 'string', description: 'CSV 文件路径或手工录入文本' },
        },
        required: ['source'],
      },
      async execute(args, exec) {
        return importSource(String(args.source ?? ''), exec?.agent?.workspace?.path ?? process.cwd())
      },
    }))

    disposers.push(tool(ctx, {
      name: 'ar_chase_today',
      description: '生成今天的催款清单与微信/短信/邮件三种话术。按逾期天数分级：0–30 天礼貌提醒、31–60 天正式催告、61–90 天升级并提示暂停供货、90 天以上提示法律途径。只给建议，不替企业做付款/停供/诉讼决定。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          customer: { type: 'string', description: '可选，按客户名或单号筛选' },
          channel: { type: 'string', enum: ['all', 'wechat', 'sms', 'email'], description: '输出渠道，默认 all' },
          persist: { type: 'boolean', description: '是否写入当日 Markdown 提醒文件，默认 true' },
        },
      },
      async execute(args) {
        const report = buildChaseReport(store, { channel: args.channel ?? 'all', customer: args.customer ?? '' })
        if (args.persist !== false) {
          try {
            await writeDigest(store, report)
          } catch {
            // Digest is best effort; the report itself is still returned.
          }
        }
        return report.text
      },
    }))

    disposers.push(tool(ctx, {
      name: 'ar_mark_paid',
      description: '登记某笔应收已回款。仅记录事实，不做付款决策。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          invoice: { type: 'string', description: '单号或内部 id' },
          paidDate: { type: 'string', description: '回款日期 YYYY-MM-DD，默认今天' },
        },
        required: ['invoice'],
      },
      async execute(args) {
        if (args.paidDate && !parseDate(String(args.paidDate))) {
          throw new Error(`回款日期无法识别：${args.paidDate}。请用 2026-12-07 这样的格式。`)
        }
        const result = await store.markPaid(String(args.invoice), args.paidDate ?? new Date())
        if (!result) throw new Error(`没有找到单号：${args.invoice}`)
        return `已登记回款：${result.invoice.customer} ${result.invoice.invoiceNo} ${formatMoney(result.invoice.amount)}，回款日 ${result.invoice.paidAt}（${result.daysLate > 0 ? `晚 ${result.daysLate} 天` : '未逾期'}）。`
      },
    }))

    disposers.push(tool(ctx, {
      name: 'ar_list_receivables',
      description: '列出应收清单，支持 open/paid/all。返回每笔的账龄分级、金额与到期日。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['open', 'paid', 'all'], description: '默认 open' },
        },
      },
      async execute(args) {
        return formatInvoiceList(store, { status: args.status ?? 'open' })
      },
    }))
  }

  // Daily digest: refresh on boot and on an hourly check while DSH is running.
  // It only writes a local Markdown file; it never messages a customer.
  void ready.then(() => refreshDaily(true)).catch(() => {})
  if (typeof ctx.interval === 'function') {
    disposers.push(ctx.interval(() => {
      void ready.then(() => refreshDaily(false)).catch(() => {})
    }, 60 * 60 * 1000))
  }

  return () => {
    for (const dispose of disposers) {
      try {
        dispose?.()
      } catch {
        // Disposal is best effort.
      }
    }
  }
}
