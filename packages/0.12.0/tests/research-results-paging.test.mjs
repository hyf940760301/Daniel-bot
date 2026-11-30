/**
 * 回归测试 · 检索结果分页／排序（P0：「检索结果只看到前 10 条」）
 *
 * 缺陷事实：`op_research_status` 用 `rows[:10]`，而服务端按订阅数降序返回 ⇒ 命中几百条时
 * 用户看到的前 10 条**全是订阅数最高那一档**，后面的候选根本取不到。
 *
 * 本测试验的是**真实代码路径**：用 node 起一个 python 子进程 import `lib/worker.py`，
 * 只把网络层（client／_job_read）换成假任务，然后直接调用 `OPS` 里的
 * `research_status`／`research_results` —— 分页、排序、上限、缺失值排最后全部走真代码。
 * 另验 JS 视图 `researchStatusView` 的分页字段透传（前端左栏与工具返回共用）。
 *
 * 假数据 37 条：订阅数递减（模拟服务端序）、均播乱序（验证"按均播排"是真排序）、
 * 3 条缺均播、2 条缺互动率。
 *
 * 跑法：node --test tests/research-results-paging.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { researchStatusView } from '../lib/research.js'

const PKG = fileURLToPath(new URL('..', import.meta.url))
const TOTAL = 37

/** 37 条假结果（归一前的原始 results 形状，交给 worker 里的 normalize_results 处理）。 */
function fakeRows() {
  const rows = []
  for (let i = 0; i < TOTAL; i += 1) {
    const row = {
      channelId: `UC${String(i).padStart(3, '0')}`,
      title: `Channel ${String(i).padStart(2, '0')}`,
      subscriberCount: 1_000_000 - i * 10_000,   // 服务端序：订阅数降序
      country: 'US',
      category: 'Tech',
      engagementRate: ((i * 7) % TOTAL + 1) / 100,
    }
    // 均播乱序且互不相同；i % 12 === 5（第 5/17/29 条）故意不给均播
    if (i % 12 !== 5) row.avgViews = ((i * 13) % TOTAL + 1) * 1_000
    if (i === 2 || i === 9) delete row.engagementRate   // 2 条缺互动率
    rows.push(row)
  }
  return rows
}

const ROWS = fakeRows()
const MISSING_AVG = ROWS.filter((r) => r.avgViews === undefined).map((r) => r.title)
const MISSING_ENGAGE = ROWS.filter((r) => r.engagementRate === undefined).map((r) => r.title)

/** python 侧的夹具：import 真 worker，只替换网络层，逐条调用 OPS，回 NDJSON-JSON。 */
const HARNESS = `
import json, sys
pkg = sys.argv[1]
sys.path.insert(0, pkg + "/lib")
sys.path.insert(0, pkg + "/vendor/.kol-tools")
import worker

payload = json.loads(sys.stdin.read())
rows = payload["rows"]
job = {
    "status": payload.get("status") or "done",
    "results": rows,
    "progressCompleted": len(rows),
    "progressTotal": len(rows),
    "foundCount": payload.get("foundCount", len(rows)),
    "keywords": ["AI glasses"],
}
class _FakeClient(object):
    pass
worker.client = lambda: _FakeClient()
worker._job_read = lambda _d, jid: (job if jid == "job-37" else {})
out = []
for call in payload["calls"]:
    fn = worker.OPS.get(call["op"])
    if fn is None:
        out.append({"ok": False, "error": {"kind": "unknown_op", "message": call["op"]}})
        continue
    try:
        out.append({"ok": True, "data": fn(call.get("args") or {})})
    except Exception as e:
        out.append({"ok": False, "error": worker._error_of(e)})
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`

/** 起 python 子进程跑一组 op 调用，返回与 calls 同序的结果数组。 */
function runWorker(calls, { rows = ROWS, status } = {}) {
  const stdout = execFileSync('python3', ['-c', HARNESS, PKG], {
    input: JSON.stringify({ rows, calls, ...(status ? { status } : {}) }),
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  return JSON.parse(stdout)
}

const namesOf = (page) => page.results.map((r) => r['红人'])

test('默认第一页：50 条（37 条全量）、hasMore=false、totalResults=37（不再把全量截成前 10）', () => {
  const [res] = runWorker([{ op: 'research_status', args: { jobId: 'job-37' } }])
  assert.equal(res.ok, true, `worker 调用失败：${JSON.stringify(res.error)}`)
  const d = res.data
  assert.equal(d.offset, 0)
  assert.equal(d.limit, 50)
  assert.equal(d.resultCount, TOTAL)
  assert.equal(d.totalResults, TOTAL)
  assert.equal(d.hasMore, false)
  assert.equal(d.resultsTruncated, false, '旧字段保留，值等于 hasMore')
  assert.equal(d.results.length, TOTAL)
  assert.equal(d.sortBy, 'subscribers')
  // 默认保持服务端序（订阅数降序）
  assert.deepEqual(namesOf(d), ROWS.map((r) => r.title))
})

test('offset=30：返回 7 条、hasMore=false、totalResults 仍是 37', () => {
  const [res] = runWorker([{ op: 'research_status', args: { jobId: 'job-37', offset: 30, limit: 10 } }])
  assert.equal(res.ok, true)
  const d = res.data
  assert.equal(d.offset, 30)
  assert.equal(d.limit, 10)
  assert.equal(d.resultCount, 7)
  assert.equal(d.results.length, 7)
  assert.equal(d.totalResults, TOTAL)
  assert.equal(d.hasMore, false)
  assert.equal(d.resultsTruncated, false)
  assert.deepEqual(namesOf(d), ROWS.slice(30).map((r) => r.title))
})

test('sortBy=avgViews：第一页是全量里均播最高的 10 条（不是原顺序前 10）', () => {
  const expected = ROWS
    .filter((r) => r.avgViews !== undefined)
    .slice()
    .sort((a, b) => b.avgViews - a.avgViews)
    .slice(0, 10)
    .map((r) => r.title)
  const [res] = runWorker([{ op: 'research_status', args: { jobId: 'job-37', sortBy: 'avgViews', limit: 10 } }])
  assert.equal(res.ok, true)
  const d = res.data
  assert.equal(d.sortBy, 'avgViews')
  assert.equal(d.hasMore, true)
  assert.deepEqual(namesOf(d), expected)
  assert.notDeepEqual(namesOf(d), ROWS.slice(0, 10).map((r) => r.title), '必须与原顺序前 10 不同')
  // 分页后仍按同一排序继续
  const [more] = runWorker([{ op: 'research_status', args: { jobId: 'job-37', sortBy: 'avgViews', offset: 10, limit: 10 } }])
  assert.deepEqual(
    namesOf(more.data),
    ROWS.filter((r) => r.avgViews !== undefined).sort((a, b) => b.avgViews - a.avgViews).slice(10, 20).map((r) => r.title),
  )
})

test('缺失均播的排在最后（不当 0 参与比较；不出现在有值条目之前）', () => {
  const [res] = runWorker([{ op: 'research_status', args: { jobId: 'job-37', sortBy: 'avgViews', limit: 50 } }])
  assert.equal(res.ok, true)
  const d = res.data
  assert.equal(d.results.length, TOTAL)
  const tail = d.results.slice(TOTAL - MISSING_AVG.length)
  assert.deepEqual(tail.map((r) => r['红人']), MISSING_AVG, '缺均播的三条按原相对序排在最后')
  for (const r of tail) assert.ok(r['均播'] === null || r['均播'] === undefined, '缺数据就是缺，不写 0')
  const withValue = d.results.slice(0, TOTAL - MISSING_AVG.length).map((r) => r['均播'])
  assert.ok(withValue.every((v) => typeof v === 'number' && v > 0), '前面全是真有均播的条目')
})

test('sortBy=engagement：同样对全量排序，缺失互动率排最后', () => {
  const [res] = runWorker([{ op: 'research_status', args: { jobId: 'job-37', sortBy: 'engagement', limit: 50 } }])
  assert.equal(res.ok, true)
  const d = res.data
  assert.equal(d.sortBy, 'engagement')
  const expected = ROWS
    .filter((r) => r.engagementRate !== undefined)
    .slice()
    .sort((a, b) => b.engagementRate - a.engagementRate)
    .map((r) => r.title)
  assert.deepEqual(d.results.slice(0, expected.length).map((r) => r['红人']), expected)
  assert.deepEqual(d.results.slice(expected.length).map((r) => r['红人']), MISSING_ENGAGE)
})

test('limit 超过 200 被夹到 200；非法 offset／limit 回落到默认值', () => {
  const [big, neg, zero, junk] = runWorker([
    { op: 'research_status', args: { jobId: 'job-37', limit: 999 } },
    { op: 'research_status', args: { jobId: 'job-37', offset: -5 } },
    { op: 'research_status', args: { jobId: 'job-37', limit: 0 } },
    { op: 'research_status', args: { jobId: 'job-37', limit: 'abc' } },
  ])
  assert.equal(big.data.limit, 200, 'limit 上限 200（与 SEO 明细分页一致）')
  assert.equal(big.data.resultCount, TOTAL, '37 条全量都取得到（这正是原缺陷的核心）')
  assert.equal(big.data.hasMore, false)
  assert.equal(neg.data.offset, 0, '负 offset 归 0')
  assert.equal(neg.data.limit, 50)
  assert.equal(zero.data.limit, 50, 'limit<=0 回落默认 50')
  assert.equal(junk.data.limit, 50, '非数值 limit 回落默认 50')
})

test('research_results：只返回结果页（无进度字段），行为与状态回读同一口径', () => {
  const [first, last, unknown] = runWorker([
    { op: 'research_results', args: { jobId: 'job-37', offset: 35, limit: 10, sortBy: 'avgViews' } },
    { op: 'research_results', args: { jobId: 'job-37', offset: 30, limit: 10 } },
    { op: 'research_results', args: { jobId: 'nope' } },
  ])
  assert.equal(first.ok, true)
  const d = first.data
  for (const k of ['progressPercent', 'progressCompleted', 'progressTotal', 'foundCount', 'keywords', 'errorMessage']) {
    assert.equal(d[k], undefined, `只返回结果，不应带 ${k}`)
  }
  assert.equal(d.jobId, 'job-37')
  assert.equal(d.offset, 35)
  assert.equal(d.resultCount, 2)
  assert.equal(d.totalResults, TOTAL)
  assert.equal(d.hasMore, false)
  assert.equal(d.resultsTruncated, false, '旧字段与状态回读同口径')
  assert.equal(d.results.length, 2)

  assert.equal(last.data.resultCount, 7)
  assert.equal(last.data.hasMore, false)
  assert.deepEqual(namesOf(last.data), ROWS.slice(30).map((r) => r.title))

  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.kind, 'job_not_found')
})

test('researchStatusView：分页／排序字段透传，中文业务说法与英文原键一致', () => {
  const view = researchStatusView({
    jobId: 'job-37', status: 'done',
    progressCompleted: 37, progressTotal: 37, foundCount: 99,
    offset: 10, limit: 10, resultCount: 10, totalResults: 37, hasMore: true,
    sortBy: 'avgViews', resultsTruncated: true,
    results: [{ 红人: 'Channel 03', 订阅数: 970000, 国家: 'US', 均播: 12000, 互动率: 0.12, 品类: 'Tech' }],
  })
  assert.equal(view.offset, 10)
  assert.equal(view.limit, 10)
  assert.equal(view.resultCount, 10)
  assert.equal(view.totalResults, 37)
  assert.equal(view.hasMore, true)
  assert.equal(view.sortBy, 'avgViews')
  assert.equal(view.resultsTruncated, true)
  // 中文业务说法
  assert.equal(view.起始位置, 10)
  assert.equal(view.每页条数, 10)
  assert.equal(view.本页条数, 10)
  assert.equal(view.结果总数, 37)
  assert.equal(view.还有更多, true)
  assert.equal(view.排序方式, '均播')
  assert.equal(view.结果已截断, true)
  assert.equal(view.候选条数, 37, '候选条数＝候选总数，不等于本页条数')
  assert.equal(view.结果摘要.length, 1)
  assert.equal(view.结果摘要[0].互动率, 0.12)
})

test('researchStatusView：老 worker（无分页字段）按"这一页就是全部"兜底，不编造还有更多', () => {
  const view = researchStatusView({
    jobId: 'job-old', status: 'done',
    results: [{ 红人: 'Channel A', 订阅数: 1, 国家: 'US', 均播: 1, 品类: 'Tech' }],
  })
  assert.equal(view.offset, 0)
  assert.equal(view.limit, 1)
  assert.equal(view.resultCount, 1)
  assert.equal(view.totalResults, 1)
  assert.equal(view.hasMore, false)
  assert.equal(view.还有更多, false)
  assert.equal(view.结果已截断, undefined)
  assert.equal(view.sortBy, 'subscribers')
  assert.equal(view.排序方式, '订阅数（默认，服务端序）')

  // 外部数据里的怪值不能命中原型链（`constructor`／`toString` 不是排序口径）
  for (const weird of ['constructor', 'toString', '__proto__', 'nope', 42]) {
    const v = researchStatusView({ jobId: 'x', sortBy: weird, results: [] })
    assert.equal(v.sortBy, 'subscribers', `sortBy=${String(weird)} 应回落默认`)
    assert.equal(v.排序方式, '订阅数（默认，服务端序）')
  }
})
