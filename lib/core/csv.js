/** Minimal CSV parser: RFC4180 quotes, CRLF/LF, UTF-8 BOM, comma or tab delimiter. */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const delimiter = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? '\t' : ','
  const rows = []
  let row = []
  let field = ''
  let quoted = false

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          quoted = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      quoted = true
    } else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch === '\r') {
      if (source[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ''))
}

export function normalizeHeader(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\uFEFF/, '')
    .replace(/[\s_\-—/\\（）()【】[\]]/g, '')
}

export function rowsToObjects(rows) {
  if (rows.length === 0) return []
  const headers = rows[0].map((header) => String(header).trim())
  return rows.slice(1).map((cells) => {
    const object = {}
    headers.forEach((header, index) => {
      if (header) object[header] = String(cells[index] ?? '').trim()
    })
    return object
  })
}

export function pickAlias(object, aliases) {
  if (!object || typeof object !== 'object') return ''
  const wanted = new Set(aliases.map(normalizeHeader))
  for (const [key, value] of Object.entries(object)) {
    if (wanted.has(normalizeHeader(key))) return String(value ?? '').trim()
  }
  return ''
}
