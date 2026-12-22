// 出处回查层：把总结里的每条结论钉回原片的帧号与时间戳，并逐条判定 ✅/⚠️/❌。
// 设计原则：账本（ledger）由本地确定性数据构建，不经过模型；模型只负责「引用」，
// 判定权完全在本地，模型说错了也会被标出来。

const SRC_LABEL = { ocr: '画面文字', asr: '口播', vision: '画面语义', meta: '元数据' }

function norm(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s，。、；：？！“”‘’（）《》「」【】·—…,.:;?!'"()\[\]{}<>|/\\~`@#%^&*_+=-]+/g, '')
}

// 中日韩字符按字切、拉丁词按词切，取相邻二元组做集合，避免 OCR 错一个字就全盘判否。
function bigrams(text) {
  const clean = norm(text)
  if (!clean) return new Set()
  const out = new Set()
  const latin = clean.match(/[a-z0-9]+/g) ?? []
  for (const word of latin) {
    if (word.length <= 2) { out.add(word); continue }
    for (let i = 0; i < word.length - 1; i += 1) out.add(word.slice(i, i + 2))
  }
  const cjk = clean.replace(/[a-z0-9]+/g, '')
  for (let i = 0; i < cjk.length - 1; i += 1) out.add(cjk.slice(i, i + 2))
  if (!out.size && clean) out.add(clean)
  return out
}

function overlap(a, b) {
  if (!a.size || !b.size) return 0
  let hit = 0
  for (const item of a) if (b.has(item)) hit += 1
  return hit / Math.min(a.size, b.size)
}

// quote 与账本原文的匹配度：子串直接满分，否则看二元组重合率。
function quoteMatch(quote, source) {
  const q = norm(quote)
  if (!q) return { score: 0, kind: 'empty' }
  const s = norm(source)
  if (!s) return { score: 0, kind: 'empty-source' }
  if (s.includes(q)) return { score: 1, kind: 'substring' }
  const score = overlap(bigrams(quote), bigrams(source))
  return { score: Number(score.toFixed(3)), kind: score >= 0.55 ? 'fuzzy' : 'weak' }
}

function fmtTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds ?? 0)))
  const m = String(Math.floor(total / 60)).padStart(2, '0')
  const s = String(total % 60).padStart(2, '0')
  return `${m}:${s}`
}

// 账本：每条 = 一个可被引用的原始证据点。frame 为抽帧文件名，t 为秒。
export function buildLedger({ ocrEntries = [], transcriptSegments = [], vision = null, frames = [], duration = 0, frameInterval = 2 }) {
  const ledger = []
  const push = (entry) => { if (entry && entry.quote) ledger.push(entry) }

  for (const entry of ocrEntries) {
    const text = String(entry.text ?? '')
    if (!text) continue
    for (const line of text.split('\n')) {
      const quote = line.trim()
      if (quote.length < 2) continue
      push({ src: 'ocr', t: Number(entry.timeSeconds ?? 0), frame: entry.frame ?? null, quote: quote.slice(0, 240) })
    }
  }

  for (const seg of transcriptSegments) {
    const quote = String(seg.text ?? '').trim()
    if (!quote) continue
    const start = Number(seg.start ?? 0)
    push({ src: 'asr', t: start, tEnd: Number(seg.end ?? start), frame: nearestFrame(frames, start), quote: quote.slice(0, 240) })
  }

  // 视觉分析有两层：vision.frames 只有时间点与帧名，真正的描述在 vision.analysis.frames。
  // 自定义 visionAnalyzer 也可能直接返回带 scene 的 frames，这里两种都吃。
  const visionFrames = Array.isArray(vision?.analysis?.frames) ? vision.analysis.frames : (Array.isArray(vision?.frames) ? vision.frames : [])
  const visionMeta = new Map((vision?.frames ?? []).map((item) => [Number(item.timeSeconds ?? 0), item.frame ?? null]))
  for (const item of visionFrames) {
    const t = Number(item.timeSeconds ?? 0)
    const quote = String(item.scene ?? item.summary ?? item.text ?? '').trim()
    if (!quote) continue
    push({ src: 'vision', t, frame: item.frame ?? visionMeta.get(t) ?? null, quote: quote.slice(0, 240) })
  }

  if (duration) push({ src: 'meta', t: 0, frame: null, quote: `时长 ${Math.round(duration)} 秒` })

  ledger.sort((a, b) => a.t - b.t)
  return ledger
}

function nearestFrame(frames, t) {
  let best = null
  for (const frame of frames ?? []) {
    if (Number(frame.timeSeconds ?? 0) <= t + 0.001) best = frame
    else break
  }
  return best?.name ?? null
}

// 给某个引用找账本里对得上的同来源证据点。容差 = 抽帧间隔的 1.5 倍 + 2 秒。
// 同一时间点可能有多行 OCR，所以先收齐容差内的候选，再按「原文重合度优先、时间距离次之」挑最好的那条。
function locate(ledger, ref, frameInterval) {
  const tol = Math.max(3, frameInterval * 1.5 + 2)
  const t = Number(ref.t ?? NaN)
  if (!Number.isFinite(t)) return null
  const candidates = []
  for (const entry of ledger) {
    if (ref.src && entry.src !== ref.src) continue
    const dist = Math.abs(entry.t - t)
    if (dist <= tol) candidates.push({ entry, dist })
  }
  if (!candidates.length) return null
  const quote = String(ref.quote ?? '')
  let best = null
  let bestScore = -1
  for (const item of candidates) {
    const match = quoteMatch(quote, item.entry.quote)
    const score = match.score * 10 - item.dist
    if (score > bestScore) { bestScore = score; best = item }
  }
  return { entry: best.entry, dist: Number(best.dist.toFixed(2)) }
}

// 判定单条引用：✅ 对得上 / ⚠️ 时间或原文对不齐 / ❌ 账本里根本没有。
export function verifyRef(ledger, ref, frameInterval = 2) {
  const src = String(ref?.src ?? '').trim()
  const quote = String(ref?.quote ?? '').trim()
  if (!src || !quote) return { verdict: '❌', reason: '引用缺 src 或 quote', src: src || null, t: ref?.t ?? null, frame: ref?.frame ?? null }
  if (!SRC_LABEL[src]) return { verdict: '❌', reason: `未知来源类型 ${src}`, src, t: ref?.t ?? null, frame: ref?.frame ?? null }
  const hit = locate(ledger, ref, frameInterval)
  if (!hit) return { verdict: '❌', reason: '账本中该时间点没有对应证据', src, t: Number(ref.t ?? 0), frame: ref?.frame ?? null }
  const match = quoteMatch(quote, hit.entry.quote)
  if (match.kind === 'substring') return { verdict: '✅', reason: '原文逐字命中', src, t: Number(ref.t ?? 0), frame: ref?.frame ?? hit.entry.frame, ledgerT: hit.entry.t, ledgerFrame: hit.entry.frame, quote: hit.entry.quote, match: match.score }
  if (match.kind === 'fuzzy') return { verdict: '⚠️', reason: `原文近似命中（${match.score}），疑似 OCR 错字`, src, t: Number(ref.t ?? 0), frame: ref?.frame ?? hit.entry.frame, ledgerT: hit.entry.t, ledgerFrame: hit.entry.frame, quote: hit.entry.quote, match: match.score }
  return { verdict: '❌', reason: `引用原文在该时间点不存在（重合 ${match.score}）`, src, t: Number(ref.t ?? 0), frame: ref?.frame ?? null, ledgerT: hit.entry.t, ledgerFrame: hit.entry.frame, ledgerQuote: hit.entry.quote, match: match.score }
}

const ITEM_FIELDS = ['keyPoints', 'tools', 'modelsAndParams', 'commandsAndEndpoints', 'steps', 'conclusions', 'timelineHighlights']

function itemText(item) {
  if (typeof item === 'string') return item
  if (!item || typeof item !== 'object') return ''
  return String(item.text ?? item.name ?? item.value ?? item.summary ?? item.command ?? item.url ?? '')
}

// 对总结对象逐条回查，写回 verdict / evidence，并汇总覆盖率。
export function verifySummary(summary, ledger, frameInterval = 2) {
  if (!summary || typeof summary !== 'object') return { summary, stats: null }
  const out = { ...summary }
  let total = 0
  let ok = 0
  let weak = 0
  let bad = 0

  for (const field of ITEM_FIELDS) {
    const list = Array.isArray(out[field]) ? out[field] : null
    if (!list) continue
    out[field] = list.map((raw) => {
      const text = itemText(raw)
      const refs = Array.isArray(raw?.evidence) ? raw.evidence : (Array.isArray(raw?.ev) ? raw.ev : [])
      const checked = refs.map((ref) => verifyRef(ledger, ref, frameInterval))
      total += Math.max(1, checked.length)
      if (!checked.length) bad += 1
      for (const item of checked) {
        if (item.verdict === '✅') ok += 1
        else if (item.verdict === '⚠️') weak += 1
        else bad += 1
      }
      const base = typeof raw === 'object' && raw ? { ...raw } : { text }
      base.text = text
      base.evidence = checked
      base.verdict = !checked.length ? '❌' : checked.some((item) => item.verdict === '✅') ? '✅' : checked.every((item) => item.verdict === '⚠️') ? '⚠️' : '❌'
      if (!checked.length) base.verdictReason = '没有给出出处'
      return base
    })
  }

  const oneSentence = out.oneSentence
  if (typeof oneSentence === 'string' && oneSentence.trim()) {
    const checked = (Array.isArray(out.oneSentenceEvidence) ? out.oneSentenceEvidence : []).map((ref) => verifyRef(ledger, ref, frameInterval))
    total += Math.max(1, checked.length)
    if (!checked.length) bad += 1
    for (const item of checked) {
      if (item.verdict === '✅') ok += 1
      else if (item.verdict === '⚠️') weak += 1
      else bad += 1
    }
    out.oneSentenceEvidence = checked
  }

  const stats = {
    claims: total,
    verified: ok,
    suspect: weak,
    unsourced: bad,
    coverage: total ? Number(((ok + weak * 0.5) / total).toFixed(3)) : 0,
    ledgerSize: ledger.length
  }
  out.evidenceStats = stats
  return { summary: out, stats }
}

// 渲染成可直接贴进笔记的 Markdown：每条结论后面挂 [时间 · 帧号 · 来源]。
export function renderNote(report, options = {}) {
  const title = report?.summary?.topic || report?.topic || '抖音视频解析'
  const lines = []
  lines.push(`# ${title}`)
  lines.push('')
  lines.push(`- 时长：${fmtTime(report?.durationSeconds ?? 0)} · 分辨率：${report?.resolution ?? '未知'} · 抽帧：${report?.frameCount ?? 0} 张`)
  lines.push(`- 出处回查：${report?.summary?.evidenceStats ? `${report.summary.evidenceStats.verified} ✅ / ${report.summary.evidenceStats.suspect} ⚠️ / ${report.summary.evidenceStats.unsourced} ❌（账本 ${report.summary.evidenceStats.ledgerSize} 条）` : '未执行'}`)
  lines.push('')

  const summary = report?.summary
  if (summary && typeof summary === 'object') {
    if (summary.oneSentence) {
      lines.push(`## 一句话结论`)
      lines.push('')
      lines.push(`${summary.oneSentence}${renderRefs(summary.oneSentenceEvidence)}`)
      lines.push('')
    }
    const section = (label, field, fmt) => {
      const list = Array.isArray(summary[field]) ? summary[field] : []
      if (!list.length) return
      lines.push(`## ${label}`)
      lines.push('')
      list.forEach((item, index) => lines.push(`${index + 1}. ${fmt(item)}${renderRefs(item.evidence)}`))
      lines.push('')
    }
    section('重点', 'keyPoints', (item) => itemText(item))
    section('工具与产品', 'tools', (item) => `${itemText(item)}${item?.role ? ` —— ${item.role}` : ''}`)
    section('型号与参数', 'modelsAndParams', (item) => `${itemText(item)}${item?.value ? ` = ${item.value}` : ''}`)
    section('命令与接口', 'commandsAndEndpoints', (item) => `\`${itemText(item)}\``)
    section('复现步骤', 'steps', (item) => itemText(item))
    section('结论与适用场景', 'conclusions', (item) => itemText(item))
    section('时间轴重点', 'timelineHighlights', (item) => `${item?.time ?? fmtTime(item?.t ?? 0)} ${itemText(item)}`)
    if (Array.isArray(summary.uncertainties) && summary.uncertainties.length) {
      lines.push('## 存疑')
      lines.push('')
      summary.uncertainties.forEach((item) => lines.push(`- ${typeof item === 'string' ? item : itemText(item)}`))
      lines.push('')
    }
  }

  if (options.withTimeline !== false) {
    lines.push('## 出处账本')
    lines.push('')
    lines.push('| 时间 | 帧 | 来源 | 原文 |')
    lines.push('| --- | --- | --- | --- |')
    for (const entry of report?.evidenceLedger ?? []) {
      lines.push(`| ${fmtTime(entry.t)} | ${entry.frame ?? '—'} | ${SRC_LABEL[entry.src] ?? entry.src} | ${String(entry.quote).replace(/\|/g, '\\|').slice(0, 120)} |`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

function renderRefs(refs) {
  if (!Array.isArray(refs) || !refs.length) return '  ❌ 无出处'
  return '  ' + refs.map((ref) => {
    const t = fmtTime(ref.t ?? 0)
    const frame = ref.frame ?? ref.ledgerFrame ?? '—'
    return `${ref.verdict} [${t} · ${frame} · ${SRC_LABEL[ref.src] ?? ref.src}]`
  }).join('')
}

export { fmtTime, SRC_LABEL }
