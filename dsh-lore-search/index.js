/**
 * dsh-lore —— 按条目检索长期记忆。
 *
 * 解决的问题：记忆库里有几页特别长（log.md、qq-inbox.md），整页 BM25（cards.mjs）
 * 只能告诉你「在哪一页」，翻不动页内。lore 把每页按 ## ~ #### 标题切成条目
 * （标题 + 摘要 + 正文），先用关键词命中小条目，再按需取那一条的全文。
 *
 * 工具：`lore`
 *   { query: "零花钱 对账" }            → 命中条目（标题 + 摘要 + 分数）
 *   { query: "...", n: 3 }             → 只要 3 条
 *   { full: "log.md:360" }             → 取该条目全文
 *   { stats: true }                    → 页数 / 条目数 / 最大的几页
 *   { rebuild: true }                  → 强制重建索引
 *
 * 打分：标题含词 +6 / 摘要含词 +3 / 都不含则按 bigram 覆盖率 ×2；
 * inbox 流水页 ×0.55、通用小标题（Session N）用摘要首句顶替并 ×0.85；
 * 一个词都没原样出现且 bigram 覆盖 < 0.6 → 判 0，压掉噪声。
 *
 * 约束：只用 node 内置模块；根目录、条数、索引位置全走 config；
 * 所有异常都在工具内部转成一句错误说明，不往外抛。
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const name = 'lore'

export const inject = ['tools']

const DEFAULTS = {
  /** 记忆库根目录。留空 → <工作目录>/.memory → ~/.memory */
  root: '',
  /** 最多返回几条 */
  topN: 5,
  /** 命中分数下限 */
  minScore: 1.5,
}

const SKIP_DIR = new Set(['.backup', '.cache', 'node_modules', '.git'])
const MAX_ENTRY_CHARS = 60000

function walk(dir, out = []) {
  let ents = []
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIR.has(e.name)) walk(p, out)
      continue
    }
    if (!e.name.endsWith('.md')) continue
    if (/\.bak-/.test(e.name)) continue
    out.push(p)
  }
  return out
}

function clean(s) {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>]/g, '')
    .trim()
}

function summaryOf(body) {
  const parts = body
    .split(/\n+/)
    .map((l) => clean(l).replace(/^\s*[-*+|]\s*/, '').replace(/^\d+[.)]\s*/, ''))
    .filter((l) => l && !/^[-|: ]+$/.test(l))
  let s = parts.slice(0, 2).join(' / ')
  if (s.length > 90) s = s.slice(0, 90) + '…'
  return s || '（空）'
}

function parseFile(abs, root) {
  const text = fs.readFileSync(abs, 'utf8')
  const lines = text.split(/\r?\n/)
  const rel = path.relative(root, abs).split(path.sep).join('/')
  const entries = []
  let cur = null
  const push = () => {
    if (!cur) return
    const body = cur.body.join('\n').trim()
    cur.body = undefined
    cur.summary = summaryOf(body)
    if (/^(Session \d+|会话\s*\d*|小节\S*)$/i.test(cur.title) || cur.title.length < 3) {
      cur.title = (cur.summary.split(' / ')[0] || cur.title).slice(0, 22)
      cur.generic = 1
    }
    cur.chars = body.length
    if (cur.title) entries.push(cur)
    cur = null
  }
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{2,4})\s+(.+?)\s*$/.exec(lines[i])
    if (m) {
      push()
      cur = { f: rel, line: i + 1, lvl: m[1].length, title: clean(m[2]), body: [] }
      continue
    }
    if (cur) cur.body.push(lines[i])
  }
  push()
  return { rel, abs, size: fs.statSync(abs).size, mtime: fs.statSync(abs).mtimeMs, entries }
}

function bigrams(s) {
  const out = new Set()
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

function scoreEntry(e, terms) {
  const t = e.title.toLowerCase()
  const s = e.summary.toLowerCase()
  let sc = 0
  const bg = bigrams(s + t)
  for (const term of terms) {
    const q = term.toLowerCase()
    if (t.includes(q)) sc += 6
    else if (s.includes(q)) sc += 3
    else if (q.length >= 2) {
      const qb = bigrams(q)
      let hit = 0
      for (const b of qb) if (bg.has(b)) hit++
      sc += (hit / qb.size) * 2
    }
  }
  const direct = terms.some((term) => {
    const q = term.toLowerCase()
    return t.includes(q) || s.includes(q)
  })
  if (!direct) {
    let cover = 0
    for (const term of terms) {
      const qb = bigrams(term.toLowerCase())
      if (!qb.size) continue
      let hit = 0
      for (const b of qb) if (bg.has(b)) hit++
      cover = Math.max(cover, hit / qb.size)
    }
    if (cover < 0.6) return 0
  }
  if (e.f.startsWith('inbox/')) sc *= 0.55
  if (e.generic) sc *= 0.85
  return sc
}

/** 找根目录：配置 > 工作目录下的 .memory > ~/.memory */
function pickRoot(cfg, exec) {
  if (cfg.root && fs.existsSync(cfg.root)) return cfg.root
  const cwd = (exec && exec.agent && exec.agent.session && exec.agent.session.header && exec.agent.session.header.cwd) || process.cwd()
  const cand = [path.join(cwd, '.memory'), path.join(os.homedir(), '.memory')]
  for (const c of cand) {
    try {
      if (fs.existsSync(path.join(c, 'MEMORY.md'))) return c
    } catch { /* 下一个 */ }
    try {
      if (fs.existsSync(c)) return c
    } catch { /* 下一个 */ }
  }
  return path.join(os.homedir(), '.memory')
}

function loadIndex(root, force) {
  const cache = path.join(root, 'tools', '.cache', 'lore-index.json')
  const files = walk(root)
  let old = null
  if (!force && fs.existsSync(cache)) {
    try {
      old = JSON.parse(fs.readFileSync(cache, 'utf8'))
    } catch {
      old = null
    }
  }
  const stamp = Object.fromEntries(
    files.map((f) => [path.relative(root, f), `${fs.statSync(f).size}:${Math.round(fs.statSync(f).mtimeMs)}`]),
  )
  if (old && JSON.stringify(old.stamp) === JSON.stringify(stamp)) return { idx: old, cache }
  const pages = files.map((f) => parseFile(f, root))
  const idx = {
    version: 1,
    built: new Date().toISOString(),
    stamp,
    pages: pages.map((p) => ({ f: p.rel, bytes: p.size, n: p.entries.length })),
    entries: pages.flatMap((p) => p.entries),
  }
  try {
    fs.mkdirSync(path.dirname(cache), { recursive: true })
    fs.writeFileSync(cache, JSON.stringify(idx))
  } catch { /* 索引写不进去也照常返回结果 */ }
  return { idx, cache }
}

function statsText(root) {
  const { idx, cache } = loadIndex(root, true)
  const out = [`页 ${idx.pages.length} / 条目 ${idx.entries.length} / 索引 ${fs.existsSync(cache) ? fs.statSync(cache).size : 0} 字节`]
  const top = idx.pages.slice().sort((a, b) => b.n - a.n).slice(0, 8)
  for (const p of top) out.push(`  ${String(p.n).padStart(4)} 条  ${p.f}  (${p.bytes} 字节)`)
  return out.join('\n')
}

function fullText(root, spec) {
  const m = /^(.+):(\d+)$/.exec(String(spec || '').trim())
  if (!m) return '用法：{ full: "log.md:360" }（文件:行号）'
  const { idx } = loadIndex(root, false)
  const e = idx.entries.find((x) => x.f === m[1] && x.line === Number(m[2]))
  if (!e) return `没这条：${m[1]}:${m[2]}（先查一次关键词拿到准确的行号）`
  const text = fs.readFileSync(path.join(root, e.f), 'utf8').split(/\r?\n/)
  let end = text.length
  for (let i = e.line; i < text.length; i++) {
    const h = /^(#{2,4})\s+/.exec(text[i])
    if (h && h[1].length <= e.lvl) {
      end = i
      break
    }
  }
  const body = text.slice(e.line - 1, Math.min(end, e.line + MAX_ENTRY_CHARS)).join('\n')
  return `== ${e.f}:${e.line} §${e.title} (${end - e.line} 行) ==\n${body}`
}

function searchText(root, terms, n, minScore) {
  const { idx } = loadIndex(root, false)
  const hits = idx.entries
    .map((e) => ({ e, s: scoreEntry(e, terms) }))
    .filter((x) => x.s > minScore)
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
  if (!hits.length) {
    return `没命中：${terms.join(' ')}（条目 ${idx.entries.length} 个全过了一遍）——换个词，或者确认记忆库根目录对不对。`
  }
  const out = [`命中 ${hits.length} 条（关键词：${terms.join(' ')}，共 ${idx.entries.length} 条目）`]
  for (const { e, s } of hits) {
    out.push(`\n[${s.toFixed(1)}] ${e.f}:${e.line} §${e.title}  (${e.chars} 字)`)
    out.push(`    ${e.summary}`)
  }
  out.push(`\n取正文：lore({ full: "${hits[0].e.f}:${hits[0].e.line}" })`)
  return out.join('\n')
}

export async function runLore(config, args, exec) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  if (!cfg.topN) cfg.topN = DEFAULTS.topN
  if (!cfg.minScore && cfg.minScore !== 0) cfg.minScore = DEFAULTS.minScore
  const root = pickRoot(cfg, exec)
  const a = args || {}
  try {
    if (a.stats) return statsText(root)
    if (a.rebuild) {
      const { idx } = loadIndex(root, true)
      return `重建完成：页 ${idx.pages.length} / 条目 ${idx.entries.length}`
    }
    if (a.full) return fullText(root, a.full)
    const terms = String(a.query || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (!terms.length) {
      return '用法：lore({ query: "关键词 空格分隔" }) 或 lore({ full: "log.md:360" }) / lore({ stats: true })'
    }
    const n = Number(a.n) > 0 ? Math.min(Number(a.n), 20) : cfg.topN
    return searchText(root, terms, n, cfg.minScore)
  } catch (err) {
    return `lore 出错：${err && err.message ? err.message : err}（根目录 ${root}）`
  }
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  try {
    const stringOutput = {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    }
    if (typeof ctx.tools?.register !== 'function') return
    ctx.effect(
      () =>
        ctx.tools.register({
        name: 'lore',
        description:
          '按条目检索长期记忆库（把长页切成标题+摘要+正文）：先用关键词命中条目，再按需取那一条全文。查某件事在记忆里的原话/细节时用它，比整页翻省上下文。',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            query: { type: 'string', description: '关键词，空格分隔，例如 "零花钱 对账"' },
            n: { type: 'number', description: '最多几条，默认 5，上限 20' },
            full: { type: 'string', description: '取某条全文："文件:行号"，例如 log.md:360' },
            stats: { type: 'boolean', description: 'true = 页数/条目数/最大的几页' },
            rebuild: { type: 'boolean', description: 'true = 强制重建索引' },
          },
        },
          output: stringOutput,
          async execute(args, exec) {
            return runLore(cfg, args, exec)
          },
        }),
      'lore: entry-level memory search',
    )
  } catch (err) {
    // 别把宿主带崩，但别静默——留一份日志，下次重启前能看见为什么没挂上
    try {
      const f = path.join(os.tmpdir(), 'dsh-lore-apply-error.log')
      fs.appendFileSync(f, `${new Date().toISOString()} ${err && err.stack ? err.stack : err}\n`)
    } catch { /* 连日志都写不了就算了 */ }
  }
}
