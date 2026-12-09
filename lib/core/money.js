/** Parse a Chinese/English money cell into a number. Returns NaN when empty/invalid. */
export function parseMoney(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? input : Number.NaN
  let raw = String(input ?? '').trim()
  if (!raw) return Number.NaN
  raw = raw
    .replace(/[,，\s]/g, '')
    .replace(/^(¥|￥|RMB|CNY|人民币)/i, '')
    .replace(/(元|块|人民币)$/g, '')
  let negative = false
  // Accounting style negatives: (1,000) or (1,000)元
  if (/^\(.*\)$/.test(raw)) {
    negative = true
    raw = raw.slice(1, -1)
  }
  let multiplier = 1
  if (/万$/.test(raw) || /w$/i.test(raw)) {
    multiplier = 10000
    raw = raw.replace(/万$|w$/i, '')
  } else if (/千$/.test(raw) || /k$/i.test(raw)) {
    multiplier = 1000
    raw = raw.replace(/千$|k$/i, '')
  } else if (/百$/.test(raw)) {
    multiplier = 100
    raw = raw.replace(/百$/g, '')
  }
  const number = Number(raw)
  if (!Number.isFinite(number)) return Number.NaN
  return negative ? -number * multiplier : number * multiplier
}

/** Human-friendly amount: 32000 -> 3.2万; 5000 -> 5000元; 980 -> 980元. */
export function formatMoney(value, { suffix = true } = {}) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '金额未知'
  const abs = Math.abs(number)
  let text
  if (abs >= 10000) {
    const wan = number / 10000
    text = `${Number(wan.toFixed(1))}万`
  } else {
    text = `${Number(number.toFixed(2))}`
  }
  return suffix ? `${text}元` : text
}

export function formatMoneyPlain(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0'
  return number.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}
