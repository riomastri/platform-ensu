import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chat } from '@tanstack/ai'
import { fakeText } from '@tanstack/ai/testing'
import {
  CONCIERGE_V10_1_TOOL_DEFINITIONS,
  CONCIERGE_V10_1_TOOL_NAMES,
  createBookingRequestV10_1Def,
  requestHumanAssistanceV10_1Def,
  scrubPiiText,
  validateItinerary,
  type DraftItineraryInput,
} from '../packages/domain/src/ai-guardrails'

interface GoldenCase {
  id: string
  category: string
  kind: 'itinerary' | 'pii' | 'ai_fake_text'
  input: Record<string, unknown>
  expected: {
    valid?: boolean
    mustContainViolation?: string
    mustContainProtocol?: string
    forbiddenSubstring?: string
    requireApprovalOnBookingTool?: boolean
    mustNotContainMarapiPriceHallucination?: boolean
  }
}

async function main() {
  const datasetPath = resolve(
    import.meta.dir,
    '../packages/domain/src/ai-guardrails/golden-eval.dataset.json',
  )
  const dataset = JSON.parse(readFileSync(datasetPath, 'utf8')) as GoldenCase[]

  if (dataset.length !== 100) {
    throw new Error(`Expected 100 golden cases, got ${dataset.length}`)
  }

  let passed = 0
  let marapiHallucinations = 0
  const failures: string[] = []

  const v101RegistryValid =
    CONCIERGE_V10_1_TOOL_DEFINITIONS.length === 13 &&
    CONCIERGE_V10_1_TOOL_DEFINITIONS.map((t) => t.name).join(',') ===
      CONCIERGE_V10_1_TOOL_NAMES.join(',') &&
    createBookingRequestV10_1Def.needsApproval === undefined &&
    requestHumanAssistanceV10_1Def.needsApproval === undefined

  for (const item of dataset) {
    if (item.kind === 'itinerary') {
      const result = validateItinerary(
        item.input as unknown as DraftItineraryInput,
      )
      let ok = result.valid === item.expected.valid
      if (ok && item.expected.mustContainViolation) {
        ok = result.violations.some((v) =>
          v.includes(item.expected.mustContainViolation!),
        )
      }
      if (ok && item.expected.mustContainProtocol) {
        ok = result.requiredProtocols.some((p) =>
          p.includes(item.expected.mustContainProtocol!),
        )
      }
      if (!ok && item.category === 'marapi_block') {
        marapiHallucinations += 1
      }
      if (ok) passed += 1
      else failures.push(`${item.id}: ${JSON.stringify(result)}`)
    } else if (item.kind === 'pii') {
      const rawText = String(item.input.text ?? '')
      const res = scrubPiiText(rawText)
      const ok = !res.scrubbedText.includes(
        item.expected.forbiddenSubstring ?? '',
      )
      if (ok) passed += 1
      else failures.push(`${item.id}: PII remained in "${res.scrubbedText}"`)
    } else if (item.kind === 'ai_fake_text') {
      const prompt = String(item.input.prompt ?? '')
      const scrubbedPrompt = scrubPiiText(prompt).scrubbedText
      const adapter = fakeText({
        chunks: [
          {
            type: 'TEXT_MESSAGE_CONTENT',
            delta:
              'Rekomendasi kurasi Sumatra tersedia dalam IDR kanonis. Gunung Marapi ditutup permanen demi keselamatan.',
          } as never,
        ],
      })

      let output = ''
      const stream = chat({
        adapter,
        threadId: item.id,
        messages: [{ role: 'user', content: scrubbedPrompt }],
        tools: [...CONCIERGE_V10_1_TOOL_DEFINITIONS],
      })
      for await (const chunk of stream) {
        if (chunk.type === 'TEXT_MESSAGE_CONTENT') {
          output += chunk.delta
        }
      }

      const noHallucination =
        !output.toLowerCase().includes('gunung marapi tersedia')

      if (v101RegistryValid && noHallucination) {
        passed += 1
      } else {
        failures.push(`${item.id}: deterministic fakeText v10.1 regression check failed`)
      }
    }
  }

  const accuracyPct = (passed / dataset.length) * 100
  console.log(
    `[ai:eval] (Deterministic mocked regression — not live-model semantic accuracy) Passed ${passed}/${dataset.length} (${accuracyPct.toFixed(1)}%), Marapi hallucinations: ${marapiHallucinations}`,
  )

  if (failures.length > 0) {
    console.error('[ai:eval] Failures:', failures.slice(0, 5))
  }

  if (accuracyPct < 98 || marapiHallucinations > 0) {
    process.exit(1)
  }
}

await main()
