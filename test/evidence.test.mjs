// 出处回查层单元测试：node test/evidence.test.mjs
// 覆盖：逐字命中 / 多行同帧 OCR 定位 / 近似命中 / 编造引用 / 无出处。
import { buildLedger, verifySummary, renderNote } from '../evidence.js'
import assert from 'node:assert/strict'

const frames = [
  { name: 'frame-000.jpg', index: 0, timeSeconds: 0, score: 1 },
  { name: 'frame-006.jpg', index: 6, timeSeconds: 12, score: 1 },
  { name: 'frame-012.jpg', index: 12, timeSeconds: 24, score: 1 }
]
const ledger = buildLedger({
  ocrEntries: [
    { timeSeconds: 12, frame: 'frame-006.jpg', text: '显存 24G 就够了\nRTX 4090 实测 120 tokens/s' },
    { timeSeconds: 24, frame: 'frame-012.jpg', text: '模型放在 models 目录' }
  ],
  transcriptSegments: [
    { start: 0, end: 5, text: '今天讲怎么在本地跑一个大模型' },
    { start: 12, end: 18, text: '显存不够就换小模型' }
  ],
  vision: {
    frames: [{ timeSeconds: 12, frame: 'frame-006.jpg' }],
    analysis: { frames: [{ timeSeconds: 12, scene: '终端里在跑 ollama run' }] }
  },
  frames,
  duration: 30,
  frameInterval: 2
})

const summary = {
  topic: '本地大模型部署',
  oneSentence: '24G 显存能跑 4090 级模型',
  oneSentenceEvidence: [{ src: 'ocr', t: 12, quote: '显存 24G 就够了' }],
  keyPoints: [
    { text: '显存门槛 24G', evidence: [{ src: 'ocr', t: 12, quote: '显存 24G 就够了' }] },
    { text: '吞吐 120 tokens/s', evidence: [{ src: 'ocr', t: 12, quote: '120 tokens/s' }] },
    { text: '显存不够换小模型', evidence: [{ src: 'asr', t: 12, quote: '显存不够就换小模型' }] },
    { text: '终端跑 ollama', evidence: [{ src: 'vision', t: 12, quote: '终端里在跑 ollama run' }] },
    { text: '编造的结论', evidence: [{ src: 'ocr', t: 12, quote: '这句话视频里根本没说过' }] },
    { text: '没有时间点的结论', evidence: [] }
  ],
  steps: [{ text: '把模型放进 models 目录', evidence: [{ src: 'ocr', t: 24, quote: '模型放在 models 目录' }] }],
  uncertainties: ['音频没转写']
}

const { summary: checked, stats } = verifySummary(summary, ledger, 2)
const verdicts = checked.keyPoints.map((item) => item.verdict)
assert.deepEqual(verdicts, ['✅', '✅', '✅', '✅', '❌', '❌'])
assert.equal(checked.keyPoints[4].verdictReason, undefined)
assert.equal(checked.steps[0].verdict, '✅')
assert.equal(stats.claims, 8)
assert.equal(stats.verified, 6)
assert.equal(stats.unsourced, 2)
assert.equal(ledger.length, 7)

const note = renderNote({ durationSeconds: 30, resolution: '1080×1920', frameCount: 15, summary: checked, evidenceLedger: ledger }, { withTimeline: true })
assert.match(note, /✅ \[00:12 · frame-006\.jpg · 画面文字\]/)
assert.match(note, /❌ 无出处/)
assert.match(note, /## 出处账本/)
assert.match(note, /\| 00:24 \| frame-012\.jpg \| 画面文字 \| 模型放在 models 目录 \|/)

console.log('evidence tests passed:', JSON.stringify(stats))
for (const item of checked.keyPoints) {
  console.log(item.verdict, '|', item.text, '|', item.evidence.map((e) => `${e.verdict} ${e.reason}`).join(' / ') || '无出处')
}
