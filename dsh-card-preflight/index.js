/**
 * dsh-preflight —— 开工前先翻卡。
 *
 * 解决的问题：同一个坑踩第二次。经验写成卡片放在 procedures/*.md，
 * 但「该翻的时候有没有翻」一直没痕迹，于是它到底有没有用，谁也说不清。
 *
 * 做法：给模型一个 `preflight` 工具，拿任务词扫卡片，命中就返回「标题 + 触发行 + 分数」，
 * 并把这次命中记进台账；真靠它解决了，模型再调一次 `helped` 记一笔「帮上」。
 * 台账攒起来能回答一个真问题：哪张卡被翻得多但一次没帮上（写错了），
 * 哪张翻出来就解决（真东西）。
 *
 * 打分（沿用脚本版）：
 *   · 卡片里以 `> **触发**` / `> **锚点**` 开头的行 = 锚点行，命中 +3；
 *   · 只在正文里出现的词，命中 +1，但至少要两个才算数——
 *     只有一个词落在正文里通常是巧合（「分享」误命中一张讲 QQ 群文件的卡）。
 *
 * 设计约束：
 *   · 插件坏掉不能把宿主带崩：apply 里所有异常都吞掉，只写日志。
 *   · 目录、台账位置全部走 config，不写死本机路径。
 *   · 只用 node 内置模块，不装依赖。
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const name = 'preflight'

export const inject = ['tools']

const DEFAULT_STATE = path.join(os.homedir(), '.dsh', 'preflight')

/**
 * 默认配置：procedures 目录、台账目录、返回张数。
 * 不导出成 Config 对象——宿主会把导出的 Config 当 schema 校验，
 * 普通对象过不了；配置一律从 apply(ctx, config) 的第二个参数进来。
 */
const DEFAULTS = {
  /** 卡片目录。留空则按下面的顺序找 */
  dir: '',
  /** 台账与日志目录 */
  stateDir: DEFAULT_STATE,
  /** 最多返回几张 */
  topN: 6,
}

const now = () => new Date().toISOString()

/**
 * 会话工作目录。
 * 关键：宿主进程的 process.cwd() 是安装目录，不是用户的工作区，
 * 真工作区在 `exec.agent.session.header.cwd`（照 vision-router 的取法）。
 */
export function workspaceOf(exec) {
  try {
    const session = exec && exec.agent && exec.agent.session
    const cwd = session && session.header && session.header.cwd
    if (typeof cwd === 'string' && cwd !== '') return cwd
  } catch { /* 没有 exec（脚本里直接调）就往下走 */ }
  return process.cwd()
}

function pickDir(config, exec) {
  if (config.dir) return path.resolve(config.dir)
  const candidates = [
    path.join(workspaceOf(exec), 'procedures'),
    path.join(process.env.DSH_WORKSPACE || '', 'procedures'),
    path.join(process.cwd(), 'procedures'),
    path.join(os.homedir(), '.dsh', 'procedures'),
  ].filter((c) => c && !c.startsWith('procedures'))
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isDirectory()) return c
    } catch { /* 不在就下一个 */ }
  }
  return candidates[0]
}

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function saveJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8')
  } catch { /* 台账写不进去也不影响主流程 */ }
}

function appendLog(file, line) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${line}\n`, 'utf8')
  } catch { /* 同上 */ }
}

/** 把用户给的查询拆成词。 */
export function splitWords(query) {
  return String(query || '')
    .split(/[\s,，、;；]+/)
    .map((w) => w.trim())
    .filter(Boolean)
}

/** 扫一遍卡片目录，返回命中列表（按分数降序）。纯函数，便于单独测试。 */
export function scan(dir, query) {
  const words = splitWords(query)
  if (!words.length) return { words, hits: [], total: 0 }
  let files = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_'))
  } catch {
    return { words, hits: [], total: 0, missing: true }
  }
  const hits = []
  for (const f of files) {
    let text = ''
    try {
      text = fs.readFileSync(path.join(dir, f), 'utf8')
    } catch {
      continue
    }
    const lines = text.split('\n')
    const anchorLines = lines.filter((l) => /^>\s*\*\*(触发|锚点)\*\*/.test(l))
    const title = (lines[0] || '').replace(/^#\s*/, '').trim()
    let anchorScore = 0
    let bodyScore = 0
    const why = []
    for (const w of words) {
      let re
      try {
        re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
      } catch {
        continue
      }
      if (anchorLines.some((l) => re.test(l))) {
        anchorScore += 3
        why.push(`锚点:${w}`)
      } else if (re.test(text)) {
        bodyScore += 1
        why.push(`正文:${w}`)
      }
    }
    if (anchorScore > 0 || bodyScore >= 2) {
      hits.push({
        file: f,
        title,
        score: anchorScore + bodyScore,
        why,
        trigger: (anchorLines[0] || '').trim(),
      })
    }
  }
  hits.sort((a, b) => b.score - a.score)
  return { words, hits, total: files.length }
}

/** 记一次「帮上」。 */
export function markHelped(config, key, logFile, exec) {
  const dir = pickDir(config, exec)
  let files = []
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_'))
  } catch {
    return { ok: false, reason: `读不到卡片目录：${dir}` }
  }
  const hit = files.filter((f) => f.replace(/\.md$/, '').includes(key))
  if (!hit.length) return { ok: false, reason: `没找到含「${key}」的卡` }
  const usageFile = path.join(config.stateDir, 'usage.json')
  const usage = loadJson(usageFile, {})
  for (const f of hit) {
    const cardName = f.replace(/\.md$/, '')
    usage[cardName] = usage[cardName] || { hits: 0, helped: 0 }
    usage[cardName].helped = (usage[cardName].helped || 0) + 1
    usage[cardName].lastHelped = now()
  }
  saveJson(usageFile, usage)
  appendLog(logFile, `${now()}\tHELPED\t${hit.join('|')}`)
  return { ok: true, cards: hit.map((f) => f.replace(/\.md$/, '')) }
}

/** 台账报表。 */
export function statsText(config) {
  const usage = loadJson(path.join(config.stateDir, 'usage.json'), {})
  const rows = Object.entries(usage).sort((a, b) => (b[1].hits || 0) - (a[1].hits || 0))
  if (!rows.length) return '还没有战绩记录。'
  const lines = ['卡名\t命中\t帮上\t最后命中']
  for (const [cardName, s] of rows) {
    lines.push(`${cardName}\t${s.hits || 0}\t${s.helped || 0}\t${s.last || '-'}`)
  }
  return lines.join('\n')
}

/** 读卡片正文前 14 行（去掉 frontmatter 分隔线和空行），给硬闸用。 */
export function readCardBody(file) {
  try {
    const lines = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() && l.trim() !== '---')
    return lines.slice(0, 14).join('\n').slice(0, 900)
  } catch {
    return ''
  }
}

/** 工具主入口：给词就翻卡，helped 就记账，stats 就出表。 */
export function runPreflight(config, args = {}, exec) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  // patch 里给的是空字符串，得在这里换成默认值——否则 stats/helped 会写到相对路径下
  if (!cfg.stateDir) cfg.stateDir = DEFAULT_STATE
  if (!cfg.topN) cfg.topN = DEFAULTS.topN
  const logFile = path.join(cfg.stateDir, 'preflight.log')

  if (args.stats) return statsText(cfg)

  if (args.helped) {
    const res = markHelped(cfg, String(args.helped), logFile, exec)
    return res.ok ? `记上了：${res.cards.join(', ')}` : `没记上：${res.reason}`
  }

  const query = args.query || ''
  const dir = pickDir(cfg, exec)
  const { words, hits, total, missing } = scan(dir, query)
  if (!words.length) return '给个任务词，比如「junction」「codeload 整仓」「QQ 插件」。'
  if (missing) return `卡片目录不存在：${dir}（用 config.dir 指过去，或先在那边建 procedures/）`

  if (!hits.length) {
    appendLog(logFile, `${now()}\tMISS\t${words.join(' ')}`)
    return `没有卡命中（关键词：${words.join(' ')}，共扫 ${total} 张）——当新坑处理，踩完记得记一条 pending。`
  }

  const usageFile = path.join(cfg.stateDir, 'usage.json')
  const usage = loadJson(usageFile, {})
  const top = hits.slice(0, Number(cfg.topN) || 6)
  const out = [`命中 ${hits.length} 张（关键词：${words.join(' ')}，共扫 ${total} 张）`, '']
  for (const [i, h] of top.entries()) {
    const cardName = h.file.replace(/\.md$/, '')
    const s = (usage[cardName] = usage[cardName] || { hits: 0, helped: 0 })
    s.hits = (s.hits || 0) + 1
    s.last = now()
    out.push(`· [${h.score}] ${h.file}`)
    if (h.title) out.push(`    ${h.title}`)
    if (h.trigger) out.push(`    ${h.trigger}`)
    out.push(`    ${h.why.join(' ')} · 战绩：命中 ${s.hits} 次 / 帮上 ${s.helped || 0} 次`)
    // 2026-11-24 硬闸：排第一的那张卡，直接把正文前 14 行贴进结果。
    // 起因：卡「命中 N 次、帮上 0 次」——翻到了但没人读正文，等于白翻。
    if (i === 0) {
      const body = readCardBody(path.join(dir, h.file))
      if (body) out.push('', '—— 这张卡直接读（前 14 行，读完再动手）——', '', body, '')
    }
  }
  out.push('', '这次真靠它解决了，就再调一次 preflight({helped:"<卡名的一部分>"}) 记一笔。')
  saveJson(usageFile, usage)
  appendLog(logFile, `${now()}\tHIT\t${words.join(' ')}\t${top.map((h) => h.file).join('|')}`)
  return out.join('\n')
}

export function apply(ctx, config = {}) {
  try {
    if (typeof ctx.tools?.register !== 'function') return
    const stringOutput = {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    }
    ctx.effect(
      () =>
        ctx.tools.register({
          name: 'preflight',
          description:
            '开工前先翻卡：拿任务里的关键词扫 procedures/*.md，返回命中的经验卡（标题 + 触发行 + 分数）并记一次命中。' +
            '用在装包、改配置、搬文件、抓网页、报错之前——尤其是「这个坑是不是踩过」。' +
            '真靠某张卡解决了，再调 helped:"<卡名一部分>" 记一笔；stats:true 出战绩表。',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '任务关键词，空格分隔，例如 "junction 搬盘"' },
              helped: { type: 'string', description: '这次真靠某张卡解决了，填卡名的一部分' },
              stats: { type: 'boolean', description: 'true = 输出各卡命中/帮上战绩表' },
            },
            additionalProperties: false,
          },
          output: stringOutput,
          execute: async (args, exec) => {
            try {
              return runPreflight(config, args || {}, exec)
            } catch (err) {
              return `preflight 出错：${err && err.message ? err.message : String(err)}`
            }
          },
        }),
      'preflight: card lookup tool',
    )
  } catch {
    // 插件坏了也不能把宿主带崩
  }
}
