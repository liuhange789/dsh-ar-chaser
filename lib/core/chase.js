import { daysBetween, formatDate, parseDate, startOfDay } from './dates.js'
import { formatMoney, formatMoneyPlain } from './money.js'

export const STAGE_META = {
  upcoming: { color: 'green', label: '未到期', rank: 0 },
  green: { color: 'green', label: '逾期 1–30 天', rank: 1 },
  yellow: { color: 'yellow', label: '逾期 31–60 天', rank: 2 },
  orange: { color: 'orange', label: '逾期 61–90 天', rank: 3 },
  red: { color: 'red', label: '逾期 90 天以上', rank: 4 },
}

export const COLOR_DOT = { green: '🟢', yellow: '🟡', orange: '🟠', red: '🔴' }

/**
 * Age buckets by overdue days. A bill due within 3 days is treated as a
 * pre-due reminder (green), matching the "到期前 3 天自动生成话术" rule.
 */
export function classifyInvoice(invoice, today = new Date()) {
  const due = parseDate(invoice.dueDate)
  const todayDate = startOfDay(today)
  const overdueDays = due ? daysBetween(due, todayDate) : 0
  const dueInDays = -overdueDays
  let stage = 'upcoming'
  if (overdueDays > 0) {
    if (overdueDays <= 30) stage = 'green'
    else if (overdueDays <= 60) stage = 'yellow'
    else if (overdueDays <= 90) stage = 'orange'
    else stage = 'red'
  } else if (dueInDays <= 3) {
    stage = 'green'
  }
  const meta = STAGE_META[stage]
  return {
    stage,
    color: meta.color,
    label: stage === 'green' && overdueDays <= 0 ? '3 天内到期' : meta.label,
    overdueDays,
    dueInDays,
    dueDate: due ? formatDate(due) : String(invoice.dueDate ?? ''),
  }
}

function salutation(invoice) {
  const contact = String(invoice.contact ?? '').trim()
  if (contact) {
    if (/总$/.test(contact) || contact.length > 2) return contact
    return `${contact}总`
  }
  const customer = String(invoice.customer ?? '').trim() || '您好'
  if (/公司|厂|店|中心|商行|门市|工作室|集团|有限|经营部/.test(customer)) {
    return `${customer}（负责人）`
  }
  return customer
}

function behaviorHint(behavior) {
  if (behavior?.code === 'slow') return '此前几笔回款也有延迟，这次请直接给一个明确日期。'
  if (behavior?.code === 'good') return '您那边一向比较准时，先跟您对一下。'
  return ''
}

/**
 * Build channel-specific copy. Tone depends on stage and the customer's
 * historical payment behavior, but never decides whether to pay/sue.
 */
export function buildMessages(invoice, stageInfo, behavior = { code: 'unknown' }, today = new Date()) {
  const who = salutation(invoice)
  const amount = formatMoney(invoice.amount)
  const amountPlain = `${formatMoneyPlain(invoice.amount)} 元`
  const no = invoice.invoiceNo ? `（单号 ${invoice.invoiceNo}）` : ''
  const hint = behaviorHint(behavior)
  const days = Math.max(0, stageInfo.overdueDays)

  let wechat
  if (stageInfo.stage === 'upcoming') {
    wechat = `${who}，提醒一下，${no}这笔 ${amount} 的货款将在 ${stageInfo.dueDate} 到期，您看这周方便安排吗？${hint}`
  } else if (stageInfo.stage === 'green') {
    wechat = days > 0
      ? `${who}，上次那笔 ${amount} 的货款到今天满 ${days} 天了，您看这周方便安排吗？${hint}`
      : `${who}，${no}这笔 ${amount} 的货款今天到期，麻烦您确认一下付款安排。${hint}`
  } else if (stageInfo.stage === 'yellow') {
    wechat = `${who}，${no}的 ${amount} 货款已逾期 ${days} 天。麻烦您给个明确的付款时间，我们好安排后续。${hint}`
  } else if (stageInfo.stage === 'orange') {
    wechat = `${who}，${no}的 ${amount} 货款已逾期 ${days} 天。按约定我们需要暂停后续供货，请您今天确认付款计划。${hint}`
  } else {
    wechat = `${who}，${no}的 ${amount} 货款已逾期 ${days} 天。若本周仍未回款，我们将按合同启动法律程序，请知悉。`
  }

  let sms
  if (stageInfo.stage === 'upcoming') {
    sms = `【回款提醒】${who}，${amount}货款将于${stageInfo.dueDate}到期，请提前安排。`
  } else if (stageInfo.stage === 'green') {
    sms = `【回款提醒】${who}，${no}${amount}货款已到期，请尽快安排付款。`
  } else if (stageInfo.stage === 'yellow') {
    sms = `【催款】${who}，${no}${amount}已逾期${days}天，请于3个工作日内回复付款计划。`
  } else if (stageInfo.stage === 'orange') {
    sms = `【催款】${who}，${no}${amount}已逾期${days}天。后续供货将暂停，请今日确认付款时间。`
  } else {
    sms = `【最后提醒】${who}，${no}${amount}已逾期${days}天。如本周未回款，我方将按合同处理。`
  }

  const subject = stageInfo.stage === 'red'
    ? `【最后提醒】${invoice.invoiceNo ?? '货款'} 已逾期 ${days} 天（${amountPlain}）`
    : stageInfo.stage === 'upcoming'
      ? `【对账提醒】${invoice.invoiceNo ?? '货款'} 将于 ${stageInfo.dueDate} 到期（${amountPlain}）`
      : `【对账提醒】${invoice.invoiceNo ?? '货款'} 已逾期 ${days} 天（${amountPlain}）`
  const emailBody = [
    `${who}：`,
    '',
    `您好。现将这笔应收与您核对：`,
    `- 客户：${invoice.customer}`,
    `- 单号：${invoice.invoiceNo ?? '未填写'}`,
    `- 金额：${amountPlain}`,
    `- 到期日：${stageInfo.dueDate}`,
    stageInfo.overdueDays > 0 ? `- 当前状态：已逾期 ${days} 天` : `- 当前状态：${stageInfo.label}`,
    invoice.note ? `- 备注：${invoice.note}` : null,
    '',
    stageInfo.stage === 'orange' || stageInfo.stage === 'red'
      ? '请在今天内回复明确的付款日期。若本周仍未回款，我方将按合同暂停后续供货并保留进一步追偿的权利。'
      : '请您确认一个具体的付款日期，方便我们安排后续对账与发货。',
    hint ? `\n补充说明：${hint}` : null,
    '',
    '此邮件仅作对账提醒，具体付款安排以双方确认及合同约定为准。',
  ].filter((line) => line !== null).join('\n')

  return { wechat, sms, email: { subject, body: emailBody } }
}

function invoiceBlock(invoice, stageInfo, behavior, channel) {
  const dot = COLOR_DOT[stageInfo.color] ?? '•'
  const lines = []
  const head = stageInfo.overdueDays > 0
    ? `${dot} ${stageInfo.label} · 逾期 ${stageInfo.overdueDays} 天`
    : `${dot} ${stageInfo.label} · ${stageInfo.dueDate} 到期`
  lines.push(`${head}`)
  lines.push(`   ${invoice.customer}${invoice.invoiceNo ? ` · ${invoice.invoiceNo}` : ''} · ${formatMoney(invoice.amount)} · ${behavior.label}`)
  if (!channel || channel === 'all' || channel === 'wechat') lines.push(`   微信：${stageInfo.messages.wechat}`)
  if (!channel || channel === 'all' || channel === 'sms') lines.push(`   短信：${stageInfo.messages.sms}`)
  if (!channel || channel === 'all' || channel === 'email') {
    lines.push(`   邮件主题：${stageInfo.messages.email.subject}`)
    lines.push(`   邮件正文：\n${stageInfo.messages.email.body.split('\n').map((line) => `     ${line}`).join('\n')}`)
  }
  return lines.join('\n')
}

/**
 * Today's chase list. `persist` writes a Markdown digest under
 * `<dataDir>/daily/YYYY-MM-DD.md`, so a boss who opens the folder later can
 * still see what was due that day.
 */
export function buildChaseReport(store, options = {}) {
  const today = options.today instanceof Date ? options.today : parseDate(options.today) ?? new Date()
  const todayText = formatDate(today)
  const channel = options.channel ?? 'all'
  const customerFilter = String(options.customer ?? '').trim()
  const open = store.openInvoices().filter((invoice) => {
    if (!customerFilter) return true
    return String(invoice.customer).includes(customerFilter) || String(invoice.invoiceNo).includes(customerFilter)
  })

  const analyzed = open.map((invoice) => {
    const stageInfo = classifyInvoice(invoice, today)
    const behavior = store.customerBehavior(invoice.customer)
    const messages = buildMessages(invoice, stageInfo, behavior, today)
    return { invoice, stageInfo: { ...stageInfo, messages }, behavior }
  })

  const actionable = analyzed.filter((item) => item.stageInfo.stage !== 'upcoming')
  const upcoming = analyzed.filter((item) => item.stageInfo.stage === 'upcoming')
  actionable.sort((a, b) => {
    const rank = STAGE_META[b.stageInfo.stage].rank - STAGE_META[a.stageInfo.stage].rank
    return rank !== 0 ? rank : b.stageInfo.overdueDays - a.stageInfo.overdueDays
  })
  upcoming.sort((a, b) => a.stageInfo.dueInDays - b.stageInfo.dueInDays)

  const overdue = actionable.filter((item) => item.stageInfo.overdueDays > 0)
  const overdueAmount = overdue.reduce((sum, item) => sum + Number(item.invoice.amount || 0), 0)
  const dueSoon = actionable.filter((item) => item.stageInfo.overdueDays <= 0)
  const dueSoonAmount = dueSoon.reduce((sum, item) => sum + Number(item.invoice.amount || 0), 0)
  const counts = overdue.reduce((acc, item) => {
    acc[item.stageInfo.color] = (acc[item.stageInfo.color] ?? 0) + 1
    return acc
  }, {})

  const lines = []
  lines.push(`今天该催谁 · ${todayText}`)
  if (customerFilter) lines.push(`筛选：${customerFilter}`)
  if (open.length === 0) {
    lines.push('')
    lines.push('没有未结清的应收款。今天可以先不催。')
  } else {
    lines.push(`逾期 ${overdue.length} 笔，合计 ${formatMoney(overdueAmount)}；3 天内到期 ${dueSoon.length} 笔，合计 ${formatMoney(dueSoonAmount)}。`)
    if (overdue.length) {
      const parts = ['red', 'orange', 'yellow', 'green']
        .filter((color) => counts[color])
        .map((color) => `${COLOR_DOT[color]}${counts[color]} 笔`)
      lines.push(`分级：${parts.join('  ')}`)
    }
    lines.push('')
    if (actionable.length === 0) {
      lines.push('今天没有已逾期或 3 天内到期的款项。')
    }
    for (const item of actionable) {
      lines.push(invoiceBlock(item.invoice, item.stageInfo, item.behavior, channel))
      lines.push('')
    }
    if (upcoming.length) {
      lines.push(`另有 ${upcoming.length} 笔未进入提醒窗口（到期日更晚），可用 /ar-list 查看。`)
      lines.push('')
    }
  }
  lines.push('说明：本清单只做提醒与话术建议。是否催收、是否停供、是否走法律途径，由你结合合同和实际关系决定。')

  const text = lines.join('\n')
  return {
    text,
    today: todayText,
    counts: { overdue: overdue.length, dueSoon: dueSoon.length, byColor: counts },
    totalOverdueAmount: overdueAmount,
    items: actionable,
  }
}

export function writeDigest(store, report) {
  return store.writeDailyDigest(report.today, report.text)
}
