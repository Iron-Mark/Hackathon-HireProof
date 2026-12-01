import { gateway } from '@ai-sdk/gateway'
import { createOpenAI } from '@ai-sdk/openai'
import type { AuditRequest, ExtractedClaims } from '@/lib/schemas'
import {
  extractClaimsWithPanDev,
  hasPanDevTextFallback,
} from '@/lib/pandev-ai.mjs'

const openai = createOpenAI({
  apiKey: process.env.MODEL_PROVIDER_KEY || '',
})

export function getModelProviderStatus(modelProviderKey?: string) {
  return {
    aiGateway: Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_AI_GATEWAY_API_KEY),
    openaiCompatible: Boolean(modelProviderKey || process.env.MODEL_PROVIDER_KEY),
    ownerByok: Boolean(modelProviderKey),
    panDevTextFallback: hasPanDevTextFallback(process.env),
    model: process.env.HIREPROOF_MODEL || 'openai/gpt-4o-mini',
  }
}

export function hasHireProofModelProvider(modelProviderKey?: string) {
  const status = getModelProviderStatus(modelProviderKey)
  return status.aiGateway || status.openaiCompatible
}

export function getHireProofModel(modelProviderKey?: string) {
  const { aiGateway, model: modelId } = getModelProviderStatus(modelProviderKey)

  if (aiGateway) {
    return gateway(modelId)
  }

  if (modelProviderKey) {
    return createOpenAI({ apiKey: modelProviderKey })(modelId.replace(/^openai\//, ''))
  }

  return openai(modelId.replace(/^openai\//, ''))
}

export { hasPanDevTextFallback }

export interface PanDevTextFallbackOptions {
  modelProviderKey?: string
  allowPlatformFallback?: boolean
  primaryFailed?: boolean
  fetchImpl?: typeof fetch
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
}

/**
 * Last-resort text-only claim extraction via PanDev free AI.
 * Strictly guards against:
 * - primary provider / BYOK precedence (only runs when primary keys are absent or primaryFailed is true, and never for owner BYOK)
 * - vision / image inputs (never calls PanDev when input.image is present)
 * - platform fallback kill switches (allowPlatformFallback: false)
 * Tool-calling loops (generateText({ tools })) must NEVER call this helper.
 */
export async function extractClaimsWithPanDevFallback(
  input: AuditRequest,
  options: PanDevTextFallbackOptions = {},
): Promise<ExtractedClaims | null> {
  if (options.allowPlatformFallback === false) return null
  if (options.modelProviderKey) return null
  if (input.image) return null

  const env = options.env || process.env
  const primaryConfigured = Boolean(
    env.AI_GATEWAY_API_KEY || env.VERCEL_AI_GATEWAY_API_KEY || env.MODEL_PROVIDER_KEY,
  )
  if (primaryConfigured && !options.primaryFailed) return null
  if (!hasPanDevTextFallback(env)) return null

  const claims = await extractClaimsWithPanDev(input, {
    fetchImpl: options.fetchImpl,
    env,
    timeoutMs: options.timeoutMs,
  })
  return (claims as ExtractedClaims | null) ?? null
}
