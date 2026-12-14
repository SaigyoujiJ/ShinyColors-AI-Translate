#!/usr/bin/env node
/**
 * 把私人 Worker 里自己的 AI 剧情译文同步成这个 Pages 站点的静态文件。
 *
 * 只从环境变量读取配置，源码里不含任何端点或密钥：
 *   SC_EXPORT_URL   导出接口地址（必填）
 *   SC_EXPORT_TOKEN 导出令牌（必填）
 *
 * 只放自己的译文，不合并 ai.shiny.fun；命中上游人工译文（www.shiny.fun/story.json）
 * 的剧情会被跳过并清理旧文件，避免盖掉人工汉化。
 *
 * 纯 Node 内置模块，无外部依赖。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const HUMAN_INDEX_URL = 'https://www.shiny.fun/story.json'
export const PAGE_LIMIT = 50
export const ZERO_ID = '0000000000000'

// ---------------------------------------------------------------- 文本口径

/** 与插件 utils/index.js 的 trim 一致。 */
export const trim = (s) => String(s == null ? '' : s).replace(/^\s+|\s+$/g, '')

/** 与插件 replaceWrap 一致：真换行转字面 \n。 */
export const escapeWrapText = (text) =>
  String(text == null ? '' : text)
    .replace(/\r?\n/g, '\\n')
    .replace(/\r/g, '\\n')

/** 与插件 trimWrap 一致：字面 \n 还原成真换行并合并连续空行（原文去重比较用）。 */
export const normalizeText = (text) =>
  trim(text)
    .replace(/(\\r)?\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\n{2,}/g, '\n')

/** RFC 4180 单元格转义。 */
export const escapeCsvCell = (value) => {
  const s = value == null ? '' : String(value)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

// ---------------------------------------------------------------- 行 ID 映射

const WEAK_ID = /^(?:row-\d+|batch|h-[0-9a-f]{16})$/

export const mapRowId = (id) => {
  const raw = String(id == null ? '' : id)
  if (raw.endsWith(':select')) return 'select'
  const rawId = raw.endsWith(':text') ? raw.slice(0, -':text'.length) : raw
  if (!rawId || /^0+$/.test(rawId) || WEAK_ID.test(rawId)) return ZERO_ID
  return rawId
}

/** 署名：非空 model 按频次降序、同频保持首次出现顺序，无则 AI。 */
export const summarizeModels = (rows) => {
  const order = []
  const counts = new Map()
  for (const row of rows) {
    const name = trim(row && row.model)
    if (!name) continue
    if (!counts.has(name)) {
      counts.set(name, 0)
      order.push(name)
    }
    counts.set(name, counts.get(name) + 1)
  }
  if (!order.length) return 'AI'
  return order
    .map((name, index) => ({ name, index, count: counts.get(name) }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((x) => x.name)
    .join(' + ')
}

/** 文件名：storyId 的 sha256 前 12 位小写 hex。 */
export const fileNameFor = (storyId) =>
  crypto.createHash('sha256').update(String(storyId)).digest('hex').slice(0, 12)

/** 原文与译文都非空才算有效行。 */
export const validRows = (rows) =>
  (Array.isArray(rows) ? rows : []).filter((row) => row && trim(row.text) && trim(row.trans))

// ---------------------------------------------------------------- CSV

export const buildStoryCsv = (storyId, rows) => {
  const usable = validRows(rows)
  if (!usable.length) return null

  const lines = ['id,name,text,trans']
  const coveredZeroTexts = new Set()
  const textRows = []

  for (const row of usable) {
    const id = mapRowId(row.id)
    const text = escapeWrapText(row.text)
    const trans = escapeWrapText(row.trans)
    const name = row.name == null ? '' : String(row.name)
    if (id === ZERO_ID) coveredZeroTexts.add(normalizeText(row.text))
    if (String(row.id == null ? '' : row.id).endsWith(':text')) {
      textRows.push({ key: normalizeText(row.text), text, trans })
    }
    lines.push([id, name, text, trans].map(escapeCsvCell).join(','))
  }

  // 历史回查按「原文」兜底：同一原文在 story 内只有唯一译文时补一条零 ID 行。
  const byText = new Map()
  for (const item of textRows) {
    if (!byText.has(item.key)) byText.set(item.key, { text: item.text, trans: new Set() })
    byText.get(item.key).trans.add(item.trans)
  }
  for (const [key, group] of byText) {
    if (group.trans.size !== 1) continue
    if (coveredZeroTexts.has(key)) continue
    lines.push([ZERO_ID, '', group.text, [...group.trans][0]].map(escapeCsvCell).join(','))
  }

  lines.push(['info', storyId, '', ''].map(escapeCsvCell).join(','))
  lines.push(['译者', summarizeModels(usable), '', ''].map(escapeCsvCell).join(','))
  return lines.join('\n')
}

// ---------------------------------------------------------------- 索引与计划

export const buildStoryIndex = (entries) =>
  [...entries]
    .sort((a, b) => (a.story < b.story ? -1 : a.story > b.story ? 1 : 0))
    .map(({ story, fileName }) => [story, fileName])

export const computeSync = ({ desired, oldIndex, diskFiles, humanSet }) => {
  const writes = []
  const removals = new Set()
  let removedByHuman = 0
  let added = 0
  let updated = 0

  for (const [story, entry] of desired) {
    writes.push({ story, fileName: entry.fileName, csv: entry.csv })
  }
  for (const [story, fileName] of oldIndex) {
    if (desired.has(story)) continue
    if (humanSet.has(story)) removedByHuman++
    if (!removals.has(fileName)) removals.add(fileName)
  }
  const desiredFiles = new Set(writes.map((w) => w.fileName))
  for (const file of diskFiles) {
    if (desiredFiles.has(file)) continue
    removals.add(file)
  }
  const knownFiles = new Set([...oldIndex.values()])
  for (const w of writes) {
    if (knownFiles.has(w.fileName)) updated++
    else added++
  }
  return { writes, removals: [...removals], stats: { added, updated, removed: removals.size, removedByHuman } }
}

// ---------------------------------------------------------------- 自检

export const parseCsvLoose = (text) => {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  const src = String(text).replace(/^\ufeff/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"') {
      quoted = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch !== '\r') {
      cell += ch
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

export const checkCsvShape = (csv) => {
  const rows = parseCsvLoose(csv)
  if (!rows.length) return 'empty'
  if (rows[0].join(',') !== 'id,name,text,trans') return 'header'
  const info = rows.find((r) => r[0] === 'info')
  const translator = rows.find((r) => r[0] === '译者')
  if (!info || !trim(info[1])) return 'info'
  if (!translator || !trim(translator[1])) return 'translator'
  return null
}

// ---------------------------------------------------------------- 网络与 IO

const fetchJson = async (url, init) => {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  return res.json()
}

export const fetchHumanIndex = async (url = HUMAN_INDEX_URL) => {
  const data = await fetchJson(url)
  if (!Array.isArray(data) || data.length < 1000)
    throw new Error(`人工译文索引异常（${Array.isArray(data) ? data.length : typeof data} 条），已中止`)
  return new Set(data.map(([k]) => k))
}

export const fetchAllExports = async (token, url, limit = PAGE_LIMIT) => {
  const stories = []
  let afterStory = ''
  for (let page = 0; page < 10000; page++) {
    const body = await fetchJson(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ afterStory, limit })
    })
    const batch = Array.isArray(body.stories) ? body.stories : []
    stories.push(...batch)
    if (body.nextAfterStory === null || body.nextAfterStory === undefined) break
    afterStory = body.nextAfterStory
  }
  return stories
}

const readOldIndex = (pagesDir) => {
  const file = path.join(pagesDir, 'story.json')
  if (!fs.existsSync(file)) return new Map()
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return new Map((Array.isArray(data) ? data : []).map(([story, fileName]) => [story, fileName]))
  } catch {
    return new Map()
  }
}

const listStoryFiles = (pagesDir) => {
  const dir = path.join(pagesDir, 'story')
  if (!fs.existsSync(dir)) return new Set()
  return new Set(
    fs.readdirSync(dir)
      .filter((f) => f.endsWith('.csv'))
      .map((f) => f.slice(0, -'.csv'.length))
  )
}

// ---------------------------------------------------------------- 主流程

export const sync = async ({ pagesDir, token, url, humanSet, stories }) => {
  const humans = humanSet || (await fetchHumanIndex())
  const exported = stories || (await fetchAllExports(token, url))

  const desired = new Map()
  let skippedHuman = 0
  let skippedEmpty = 0
  const modelCounts = new Map()
  let totalRows = 0

  for (const item of exported) {
    const story = String(item && item.story)
    if (!story) continue
    if (story.startsWith('type-text/')) continue
    if (humans.has(story)) {
      skippedHuman++
      continue
    }
    const csv = buildStoryCsv(story, item.rows)
    if (!csv) {
      skippedEmpty++
      continue
    }
    const usable = validRows(item.rows)
    totalRows += usable.length
    for (const row of usable) {
      const name = trim(row.model)
      if (name) modelCounts.set(name, (modelCounts.get(name) || 0) + 1)
    }
    desired.set(story, { fileName: fileNameFor(story), csv })
  }

  const oldIndex = readOldIndex(pagesDir)
  const diskFiles = listStoryFiles(pagesDir)
  const plan = computeSync({ desired, oldIndex, diskFiles, humanSet: humans })

  const index = buildStoryIndex([...desired].map(([story, e]) => ({ story, fileName: e.fileName })))
  for (const [story] of index) {
    if (humans.has(story)) throw new Error(`自检失败：story.json 命中人工译文 ${story}`)
  }
  for (const [story] of index) {
    const problem = checkCsvShape(desired.get(story).csv)
    if (problem) throw new Error(`自检失败：${story} 的 CSV ${problem}`)
  }

  const storyDir = path.join(pagesDir, 'story')
  fs.mkdirSync(storyDir, { recursive: true })
  for (const w of plan.writes) {
    const file = path.join(storyDir, `${w.fileName}.csv`)
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    if (existing !== w.csv) fs.writeFileSync(file, w.csv)
  }
  for (const file of plan.removals) {
    const target = path.join(storyDir, `${file}.csv`)
    if (fs.existsSync(target)) fs.rmSync(target)
  }
  const indexText = JSON.stringify(index)
  const indexFile = path.join(pagesDir, 'story.json')
  const oldText = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : null
  if (oldText !== indexText) fs.writeFileSync(indexFile, indexText)

  return {
    exportedStories: exported.length,
    skippedHuman,
    skippedEmpty,
    publicStories: desired.size,
    totalRows,
    models: [...modelCounts.entries()].sort((a, b) => b[1] - a[1]),
    ...plan.stats
  }
}

const main = async () => {
  const url = process.env.SC_EXPORT_URL
  const token = process.env.SC_EXPORT_TOKEN
  if (!url || !token) {
    console.error('缺少 SC_EXPORT_URL 或 SC_EXPORT_TOKEN 环境变量')
    process.exit(1)
  }
  const pagesDir = process.env.PAGES_DIR || process.cwd()
  const summary = await sync({ pagesDir, token, url })

  const lines = [
    `导出 story 数：${summary.exportedStories}`,
    `命中上游人工跳过：${summary.skippedHuman}`,
    `空故事跳过：${summary.skippedEmpty}`,
    `公开 CSV：${summary.publicStories}`,
    `总行数：${summary.totalRows}`,
    `新增 ${summary.added} / 更新 ${summary.updated} / 删除 ${summary.removed}（其中命中人工 ${summary.removedByHuman}）`,
    `模型分布：${summary.models.map(([n, c]) => `${n} ${c}`).join('、') || '无'}`
  ]
  console.log(lines.join('\n'))

  const stepSummary = process.env.GITHUB_STEP_SUMMARY
  if (stepSummary) {
    const md = [
      '## AI 译文同步',
      '',
      '| 指标 | 数值 |',
      '| --- | --- |',
      `| 导出 story 数 | ${summary.exportedStories} |`,
      `| 命中上游人工跳过 | ${summary.skippedHuman} |`,
      `| 空故事跳过 | ${summary.skippedEmpty} |`,
      `| 公开 CSV | ${summary.publicStories} |`,
      `| 总行数 | ${summary.totalRows} |`,
      `| 新增 / 更新 / 删除 | ${summary.added} / ${summary.updated} / ${summary.removed} |`,
      `| 其中命中人工删除 | ${summary.removedByHuman} |`,
      `| 模型分布 | ${summary.models.map(([n, c]) => `${n} ${c}`).join('、') || '无'} |`,
      ''
    ].join('\n')
    fs.appendFileSync(stepSummary, md)
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch((e) => {
    console.error('sync failed: ' + (e && e.message ? e.message : e))
    process.exit(1)
  })
}
