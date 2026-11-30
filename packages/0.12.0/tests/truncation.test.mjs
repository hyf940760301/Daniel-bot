/**
 * 回归测试 · 静默截断（TICKET：所有列表只出去 30 条，却不告诉任何人）
 *
 * 缺陷事实：出口 `scrub()` / `renameAndScrub()` 把任意数组 `slice(0, 30)`，
 * 返回体里既没有总数、也没有「还有更多」——SEO 热力图 320 行只出去 30 行，
 * 模型因此答「无法展示排名明细」。本测试钉住四条：
 *   ① 320 条默认按 50 一页返回，必须带 `总行数=320`／`本页行数`／`还有更多`／`下一页 offset`；
 *   ② 连续翻页取完：行数相加 = 320，无重复、无遗漏；
 *   ③ 任何 >30 的数组都必须有真实总数（没有 `总数` 即失败，杜绝"30 条当全部"）；
 *   ④ 单条字符串过长可截断，但必须标 `…（已截断，共 X 字符）`。
 *
 * 跑法：node --test tests/truncation.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { apply, __setRunnerForTests } from '../lib/index.js'
import { renameAndScrub } from '../lib/normalize.js'
import { PAGE_DEFAULT, PAGE_MAX, pageOf, paginateLists, truncateForDisplay } from '../lib/pagination.js'

const PKG = fileURLToPath(new URL('..', import.meta.url))

function fakeCtx () {
  const got = []
  return { got, ctx: { tools: { register: (t) => got.push(t) } } }
}

const { ctx, got } = fakeCtx()
apply(ctx, { python: 'python3', timeoutMs: 5000, trace: 'off' })
const TOOL = (name) => {
  const t = got.find((x) => x.name === name)
  assert.ok(t, `${name} 没注册上`)
  return t
}
const RUN = TOOL('daniel_run')
const SKILLS = TOOL('daniel_skills_read')
const BATCH = TOOL('daniel_batch')

let REPLIES = []
let CALLS = []
__setRunnerForTests((argv) => {
  CALLS.push(argv)
  const reply = REPLIES.shift()
  return reply || { ok: true, exitCode: 0, data: null, error: null }
})
function mock (replies) {
  CALLS = []
  REPLIES = Array.isArray(replies) ? replies.slice() : [replies]
  return () => { CALLS = []; REPLIES = [] }
}

/** 320 行「关键词 × 品牌」明细（与 SEO 热力图摊平后的形状一致）。 */
function rows320 () {
  return Array.from({ length: 320 }, (_, i) => ({
    关键词: `kw-${String(i).padStart(3, '0')}`,
    品牌: `brand-${i % 8}`,
    最佳排名: i + 1,
    播放量: 1000 + i,
  }))
}
const ARGV = ['lists', 'items', '--list', '1']

test('320 条默认返回：总行数=320、本页=50、还有更多=true、下一页 offset=50（不静默截断）', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { 明细: rows320() }, error: null })
  try {
    const out = await RUN.execute({ argv: ARGV }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    const d = out.data
    assert.equal(d['明细'].length, PAGE_DEFAULT, '默认每页 50 条')
    assert.equal(d['总行数'], 320, '总数必须是真实的 320，不是本页长度')
    assert.equal(d['本页行数'], 50)
    assert.equal(d['还有更多'], true)
    assert.equal(d['下一页 offset'], 50)
    assert.equal(d['已截断'], '是')
    assert.equal(d['已返回'], 50)
    assert.equal(d['总数'], 320, '必须显式写「总数」')
    assert.equal(d['总条数'], 320)
    assert.equal(d['取下一批的参数']['offset'], 50)
    assert.equal(d['取下一批的参数']['limit'], 50)
    assert.match(d['分页说明'], /已截断：是；已返回 50 条；总数 320 条/)
    // 顶层也带分页摘要：模型不下钻 data 也能看到「还有更多」
    assert.equal(out['总行数'], 320)
    assert.equal(out['还有更多'], true)
    assert.equal(out['下一页 offset'], 50)
  } finally { restore() }
})

test('连续翻页取完：行数相加 = 320，无重复、无遗漏', async () => {
  const all = rows320()
  let offset = 0
  let sum = 0
  const seen = new Set()
  for (let i = 0; i < 20; i += 1) {
    const restore = mock({ ok: true, exitCode: 0, data: { 明细: all }, error: null })
    try {
      const out = await RUN.execute({ argv: ARGV, offset, limit: 50 }, {})
      const d = out.data
      assert.equal(d['总行数'], 320)
      assert.equal(d['本页行数'], d['明细'].length)
      assert.ok(d['明细'].length <= PAGE_MAX, '单页不许超过 200')
      sum += d['明细'].length
      for (const row of d['明细']) seen.add(row['关键词'])
      if (!d['还有更多']) {
        assert.equal('下一页 offset' in d, false, '最后一页不该再给下一页')
        break
      }
      assert.equal(d['下一页 offset'], offset + d['明细'].length)
      offset = d['下一页 offset']
    } finally { restore() }
  }
  assert.equal(sum, 320, '分页行数相加必须等于总数')
  assert.equal(seen.size, 320, '分页不许重复或遗漏')
})

test('>30 的数组必须带真实总数：31 条也要写「总数=31、已截断=否」', async () => {
  const rows = rows320().slice(0, 31)
  const restore = mock({ ok: true, exitCode: 0, data: { 明细: rows }, error: null })
  try {
    const out = await RUN.execute({ argv: ARGV }, {})
    const d = out.data
    assert.equal(d['明细'].length, 31, '31 条一页就能放下，原样返回')
    assert.equal(d['总行数'], 31, '>30 的数组若缺总数，就还是"30 条当全部"的旧缺陷')
    assert.equal(d['本页行数'], 31)
    assert.equal(d['还有更多'], false)
    assert.equal(d['已截断'], '否')
    assert.equal(d['总数'], 31)
    assert.equal('取下一批的参数' in d, false, '没有更多就不该给下一批参数')
  } finally { restore() }
})

test('嵌套数组不再被砍到 30：一条记录里的 100 条视频原样保留', async () => {
  const data = {
    名单: [{
      红人: 'Channel A',
      视频: Array.from({ length: 100 }, (_, i) => ({ 标题: `v${i}` })),
    }],
  }
  const restore = mock({ ok: true, exitCode: 0, data, error: null })
  try {
    const out = await RUN.execute({ argv: ARGV }, {})
    assert.equal(out.data['名单'].length, 1)
    assert.equal(out.data['名单'][0]['视频'].length, 100, '嵌套明细不是列表页，不能按 30 切')
    assert.equal(out.data['总行数'], 1)
  } finally { restore() }
})

test('renameAndScrub 不再切 30：320 条原样改名', () => {
  const raw = { items: Array.from({ length: 320 }, (_, i) => ({ id: i, name: `n${i}` })) }
  const out = renameAndScrub(raw)
  assert.equal(out['条目'].length, 320, '批量出口也不能静默砍到 30')
  assert.equal(out['条目'][319]['名称'], 'n319')
})

test('daniel_batch 出口也显式分页：320 条 → 50 条＋总数 320＋下一批参数', async () => {
  const restore = mock({ ok: true, exitCode: 0, data: { items: rows320() }, error: null })
  try {
    const out = await BATCH.execute({ calls: [ARGV] }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    const d = out.data['results'][0]['data']
    assert.equal(d['条目'].length, 50)
    assert.equal(d['总行数'], 320)
    assert.equal(d['还有更多'], true)
    assert.equal(d['已截断'], '是')
    assert.equal(d['取下一批的参数']['offset'], 50)
    assert.match(d['取下一批的参数']['用法'], /daniel_run/)
  } finally { restore() }
})

test('长字符串截断必须标注原始字符数', async () => {
  const long = '判据'.repeat(10000)          // 20000 字符
  const text = truncateForDisplay(long, 12000)
  assert.equal(text.length, 12000 + '…（已截断，共 20000 字符）'.length)
  assert.ok(text.startsWith('判据判据'))
  assert.match(text, /…（已截断，共 20000 字符）$/)

  // 工具链里也一样：能力正文超过 12000 字时，返回体必须带这个标注。
  const restore = mock({ ok: true, exitCode: 0, data: { 能力域: 'kol-screening', 正文: long }, error: null })
  try {
    const out = await SKILLS.execute({ skill: 'kol-screening', section: 1 }, {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.match(out.data['正文'], /…（已截断，共 20000 字符）$/)
    assert.equal(out.data['正文'].length, 12000 + '…（已截断，共 20000 字符）'.length)
  } finally { restore() }
})

test('worker 分页上限 200：limit=999 夹到 200，总数仍是 320 并给出 nextOffset', () => {
  const rows = rows320().map((r, i) => ({
    channelId: `UC${String(i).padStart(3, '0')}`,
    title: r['关键词'],
    subscriberCount: 1_000_000 - i,
    country: 'US',
    category: 'Tech',
    avgViews: 1000 + i,
    engagementRate: 0.03,
  }))
  const harness = `
import json, sys
pkg = sys.argv[1]
sys.path.insert(0, pkg + "/lib")
sys.path.insert(0, pkg + "/vendor/.kol-tools")
import worker
payload = json.loads(sys.stdin.read())
rows = payload["rows"]
job = {"status": "done", "results": rows, "progressCompleted": len(rows), "progressTotal": len(rows)}
class _FakeClient(object):
    pass
worker.client = lambda: _FakeClient()
worker._job_read = lambda _d, jid: job
out = worker.OPS["research_status"]({"jobId": "job-320", "limit": 999})
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`
  const stdout = execFileSync('python3', ['-c', harness, PKG], {
    input: JSON.stringify({ rows }),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  const d = JSON.parse(stdout)
  assert.equal(d.limit, 200, '旧口径夹到 50，现在上限 200')
  assert.equal(d.resultCount, 200)
  assert.equal(d.totalResults, 320)
  assert.equal(d.hasMore, true)
  assert.equal(d.truncated, true)
  assert.equal(d.nextOffset, 200)
  assert.equal(d.results.length, 200)
})

test('分页字段与 SEO 明细同一套：总行数／本页行数／还有更多／下一页 offset', () => {
  const page = pageOf(rows320(), { offset: 100, limit: 50 })
  assert.equal(page['总行数'], 320)
  assert.equal(page['本页行数'], 50)
  assert.equal(page['还有更多'], true)
  assert.equal(page['下一页 offset'], 150)
  assert.deepEqual(page['分页'], { offset: 100, limit: 50, 总行数: 320, 本页行数: 50, 还有更多: true, '下一页 offset': 150 })

  const paged = paginateLists({ 明细: rows320() }, { offset: 0, limit: 200 })
  assert.equal(paged['明细'].length, 200)
  assert.equal(paged['总行数'], 320)
  assert.equal(paged['下一页 offset'], 200)
})
