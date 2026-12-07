import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv, rowsToObjects, pickAlias } from '../src/core/csv.js'
import { parseMoney, formatMoney } from '../src/core/money.js'
import { parseDate, daysBetween, formatDate } from '../src/core/dates.js'
import { classifyInvoice, buildMessages, buildChaseReport } from '../src/core/chase.js'
import { behaviorLabel } from '../src/core/store.js'

test('CSV parses quoted commas and CRLF', () => {
  const rows = parseCsv('客户,金额,备注\r\n"华东,建材",32000,"含,税"\r\n')
  assert.deepEqual(rows[1], ['华东,建材', '32000', '含,税'])
  const objects = rowsToObjects(rows)
  assert.equal(objects[0]['客户'], '华东,建材')
})

test('header aliases are matched after normalization', () => {
  const object = { ' 客户名称 ': '甲公司', 应收金额: '1.2万', 到期日期: '2026-12-20' }
  assert.equal(pickAlias(object, ['客户', '客户名称']), '甲公司')
  assert.equal(pickAlias(object, ['amount', '应收金额']), '1.2万')
})

test('money parses 万/元/commas', () => {
  assert.equal(parseMoney('3.2万'), 32000)
  assert.equal(parseMoney('￥1,200.50'), 1200.5)
  assert.equal(parseMoney('5000元'), 5000)
  assert.equal(formatMoney(32000), '3.2万元')
  assert.equal(formatMoney(5000), '5000元')
})

test('dates parse ISO, Chinese and relative input', () => {
  const base = new Date(2026, 11, 7)
  assert.equal(formatDate(parseDate('2026-12-20')), '2026-12-20')
  assert.equal(formatDate(parseDate('2026年12月20日')), '2026-12-20')
  assert.equal(formatDate(parseDate('明天', base)), '2026-12-08')
  assert.equal(daysBetween(new Date(2026, 11, 1), new Date(2026, 11, 7)), 6)
})

test('age buckets map to green/yellow/orange/red', () => {
  const today = new Date(2026, 11, 7)
  const make = (days) => classifyInvoice({ dueDate: formatDate(new Date(2026, 11, 7 - days)) }, today)
  assert.equal(make(-3).stage, 'green') // due in 3 days -> pre-due reminder
  assert.equal(make(0).stage, 'green')
  assert.equal(make(30).stage, 'green')
  assert.equal(make(31).stage, 'yellow')
  assert.equal(make(60).stage, 'yellow')
  assert.equal(make(61).stage, 'orange')
  assert.equal(make(90).stage, 'orange')
  assert.equal(make(91).stage, 'red')
})

test('wechat copy matches staged tone and includes amount/days', () => {
  const today = new Date(2026, 11, 7)
  const invoice = {
    customer: '华东建材',
    contact: '张总',
    invoiceNo: 'AR-001',
    amount: 32000,
    dueDate: '2026-10-23',
  }
  const info = classifyInvoice(invoice, today)
  const messages = buildMessages(invoice, info, { code: 'unknown' })
  assert.match(messages.wechat, /张总/)
  assert.match(messages.wechat, /3\.2万/)
  assert.match(messages.wechat, /45 天/)
  assert.match(messages.sms, /逾期45天/)
  assert.match(messages.email.subject, /AR-001/)
})

test('behavior label derives from payment history', () => {
  assert.equal(behaviorLabel([]).code, 'unknown')
  assert.equal(behaviorLabel([{ daysLate: 0 }, { daysLate: -2 }]).code, 'good')
  assert.equal(behaviorLabel([{ daysLate: 10 }, { daysLate: 20 }]).code, 'slow')
})

test('daily report sorts overdue by severity and totals amount', () => {
  const store = {
    openInvoices: () => [
      { customer: '甲', invoiceNo: 'A1', amount: 10000, dueDate: '2026-11-30', status: 'open' },
      { customer: '乙', invoiceNo: 'B1', amount: 20000, dueDate: '2026-08-01', status: 'open' },
      { customer: '丙', invoiceNo: 'C1', amount: 5000, dueDate: '2026-12-09', status: 'open' },
    ],
    customerBehavior: () => ({ code: 'unknown', label: '无历史回款' }),
  }
  const report = buildChaseReport(store, { today: new Date(2026, 11, 7) })
  assert.match(report.text, /逾期 2 笔，合计 3万元/)
  assert.ok(report.text.indexOf('乙') < report.text.indexOf('甲'))
  assert.match(report.text, /3 天内到期 1 笔/)
  assert.match(report.text, /不替代|由你/)
})
