/**
 * 单元测试 · 判据前置（2026-11-18 P0-4，审计 `out/audit/A-answer-quality.md` §2.2／P0-4）
 *
 * 要守的两件事：
 *   ① `packs/kol/cards/threshold.json`（互动率按粉丝分档）与 `cards/cpm.json`（CPM 三档处置）
 *      不再"零引用"——它们必须真的出现在工具返回里，且是**业务口径**（不出现文件名、内部键）；
 *   ② `kol_guide` 的「判据」按问题族给不同门槛（报价→CPM 基准＋三档；筛人→订阅＋均播＋互动＋更新），
 *      并且带「为什么现在做」「什么时候该调」这类**判断**，不是把流程再抄一遍。
 *
 * 跑法：node --test daniel-bot/packages/0.12.0/tests/criteria-cards.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  loadThresholdCards, loadCpmCards, resetCardsCache,
  followerTierOf, engagementReferenceOf, judgeKolProfile,
  cpmDispositionOf, cpmMethodOf,
} from '../lib/cards.js'
import { apply, __setWorkerForTests } from '../lib/index.js'

function registerTools (cfg = {}) {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { python: 'python3', timeoutMs: 5000, trace: 'off', ...cfg })
  return Object.fromEntries(got.map((t) => [t.name, t]))
}

test('① 门槛卡读得到，且互动率分档是卡里的原值（7／5／3.5／3／2）', () => {
  resetCardsCache()
  const cards = loadThresholdCards()
  assert.ok(cards.length >= 5, `门槛卡至少 5 张，实际 ${cards.length}`)
  const eng = cards.find((c) => c.id === 'threshold.engagement')
  assert.ok(eng, '缺互动率卡')
  assert.deepEqual(eng.suggested.by_follower_tier, { nano: 7, micro: 5, mid: 3.5, macro: 3, mega: 2 })
  assert.equal(followerTierOf(9999).tier, 'nano')
  assert.equal(followerTierOf(230000).tier, 'mid')
  assert.equal(followerTierOf(1500000).tier, 'mega')
  assert.equal(engagementReferenceOf(230000).参考线, 3.5, '23 万粉应按 3.5% 这条线')
  assert.equal(engagementReferenceOf(5000).参考线, 7, '小号要更严')
})

test('② 补资料筛人：judgeKolProfile 四项门槛都下结论，且用的都是卡里的数', () => {
  const out = judgeKolProfile({ subscribers: 230000, avgViews: 4000, engagementRate: '3.00%', daysSinceUpdate: 45 })
  assert.ok(out && Array.isArray(out.门槛对照))
  assert.equal(out.门槛对照.length, 4, '订阅／均播／互动率／更新四项')
  const by = Object.fromEntries(out.门槛对照.map((r) => [r.维度, r]))
  assert.match(by['订阅数'].结论, /在建议区间内/)
  assert.equal(by['订阅数'].实际, '23 万', '数字要讲业务写法（万）')
  assert.match(by['均播（近 10 条）'].结论, /低于 5000/)
  assert.match(by['互动率'].结论, /低于 .*3\.5%/, '互动率要按粉丝档给参考线')
  assert.match(by['最近更新'].结论, /超过 30 天没更新/)
  assert.ok(out.怎么用这几个数, '要带"这四个数怎么用"的取舍口径')
  // 四项都算不出时返回 null（不硬凑空表）
  assert.equal(judgeKolProfile({}), null)
})

test('③ CPM 三档处置：cpmDispositionOf 三档齐全，cpmMethodOf 讲清分母用均播', () => {
  resetCardsCache()
  assert.ok(Object.keys(loadCpmCards()).length >= 5, 'CPM 卡至少 5 张')
  const high = cpmDispositionOf('high')
  assert.equal(high.档位, '明显高于基准')
  assert.match(high.处置, /1\.5 倍/)
  assert.ok(Array.isArray(high.接下来) && high.接下来.length >= 1)
  assert.equal(cpmDispositionOf('low').档位, '低于基准')
  assert.equal(cpmDispositionOf('fair').档位, '略高于基准', 'fair 要映射到 normal 那张卡')
  assert.equal(cpmDispositionOf('unknown'), null)
  assert.match(cpmMethodOf().算法, /均播/)
})

test('④ kol_calc：报价判断带上「处置」与「算法」（死数据真正用起来）', async () => {
  const tools = registerTools()
  const out = await tools.kol_calc.execute({ quote: 2000, avgViews: 12000, platform: 'youtube' }, {})
  assert.equal(out.ok, true)
  assert.equal(out.data['判断'].band, 'high')
  assert.equal(out.data['处置'].档位, '明显高于基准')
  assert.match(out.data['处置'].处置, /1\.5 倍/)
  assert.match(out.data['算法'].算法, /均播/)
  assert.doesNotMatch(JSON.stringify(out), /values\.cpm|daniel-bot\/kol-values/, '不许把内部键/文件路径讲给用户')
})

test('⑤ kol_guide 判据：报价族给 CPM 基准＋算法＋三档，筛人族给订阅＋均播＋怎么用', async () => {
  const tools = registerTools()
  const pricing = await tools.kol_guide.execute({ question: '这个报价贵不贵', workspace: 90002 }, {})
  const pCards = pricing.data['判据'].门槛
  const dims = pCards.map((c) => c.维度)
  assert.ok(dims.some((d) => /CPM 基准/.test(d)), `缺基准表：${dims.join('|')}`)
  assert.ok(dims.includes('低于基准') && dims.includes('略高于基准') && dims.includes('明显高于基准'),
    `三档必须齐全（现 ${dims.join('|')}）`)
  assert.match(JSON.stringify(pCards), /YouTube 100/, '基准表要带 SOP 的数字')

  const screening = await tools.kol_guide.execute({ question: '帮我找20个做智能眼镜测评的红人', workspace: 90002 }, {})
  const sCards = screening.data['判据'].门槛
  const sDims = sCards.map((c) => c.维度).join('|')
  assert.match(sDims, /订阅数/)
  assert.match(sDims, /均播/)
  assert.ok(screening.data['判据'].为什么现在做, '要带「为什么现在做」（判断理由，不是流程）')
  assert.ok(screening.data['判据'].怎么用, '要带阈值怎么调的取舍')

  // 判据是业务口径：不出现卡文件名、内部键
  assert.doesNotMatch(JSON.stringify(screening.data['判据']), /threshold\.json|cpm\.json|by_follower_tier|suggested/)
})

test('⑥ kol_profile：补资料筛人时带「判据对照」，回答落点是能不能用而不是四块数据', async () => {
  const now = Date.now()
  const video = (i, views, likes, comments) => ({
    title: `video ${i}`,
    views,
    likes,
    comments,
    durationSecs: 600,
    publishTime: new Date(now - (i + 1) * 86400000).toISOString(),
    contentType: 'VIDEO_ON_DEMAND',
    videoUrl: `https://example.com/v${i}`,
  })
  __setWorkerForTests((op) => {
    if (op !== 'kol_profile') throw new Error(`意外的 op: ${op}`)
    return {
      seconds: 1.2,
      raw: {
        detail: { title: 'Test Channel', channelId: 'UC1', subscriberCount: 230000, country: 'US', viewCount: 9000000, videoCount: 280 },
        videos: [video(0, 4000, 120, 10), video(1, 4200, 130, 12), video(2, 3900, 110, 8), video(3, 4100, 125, 9)],
        insight: {},
      },
    }
  })
  try {
    const tools = registerTools()
    const out = await tools.daniel_kol_profile.execute({ handle: '@test' }, {})
    assert.equal(out.ok, true)
    const rows = out.data['判据对照'].门槛对照
    assert.equal(rows.length, 4, '四项门槛都要对照')
    assert.match(rows.map((r) => r.结论).join(' '), /低于 5000|低于 .*参考线/, '要明确卡在哪条线')
    assert.doesNotMatch(JSON.stringify(out.data), /threshold\.json|by_follower_tier/, '不许暴露卡文件与内部键')
  } finally {
    __setWorkerForTests(null)
  }
})
