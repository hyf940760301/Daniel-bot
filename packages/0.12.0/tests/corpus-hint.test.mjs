/**
 * 写邮件/报价/背调必须带「必读语料」：不能让模型现编
 * （2026-11-19 实测：四封 pitch 一封都没读 kol-outreach）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'

function kolGuide () {
  const got = []
  apply({ tools: { register: (t) => got.push(t) } }, { trace: 'off' })
  const t = got.find(x => x.name === 'kol_guide')
  assert.ok(t, 'kol_guide 没注册上')
  return t
}

test('节点能力带必读语料：写邮件指 kol-outreach，报价指 kol-negotiation', async () => {
  const cases = [
    ['给这批人写首封邮件', 'kol-outreach'],
    ['红人还没回，怎么跟进', 'kol-outreach'],
    ['这个报价贵不贵', 'kol-negotiation'],
  ]
  for (const [question, expected] of cases) {
    const out = await kolGuide().execute({ question }, {})
    assert.equal(out.ok, true, `${question} 调用失败`)
    const hint = out.data['节点能力']?.['必读语料']
    assert.ok(Array.isArray(hint) && hint.length > 0, `${question} 没带必读语料`)
    assert.ok(hint.some(item => item['名称'] === expected), `${question} 期望 ${expected}，实际 ${JSON.stringify(hint)}`)
  }
})
