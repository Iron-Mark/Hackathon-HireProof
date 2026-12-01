import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import {
  DEFAULT_PANDEV_API_BASE,
  PANDEV_MODEL,
  callPanDevTextCompletion,
  extractClaimsWithPanDev,
  getPanDevApiBase,
  hasPanDevTextFallback,
  parsePanDevClaimsJson,
} from '../lib/pandev-ai.mjs'
import { extractClaimsFromText } from '../lib/claim-extraction.mjs'

async function loadAiModelModule(env = {}) {
  const source = await fs.readFile(new URL('../lib/ai-model.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText

  const gatewayCalls = []
  const openaiCalls = []

  const context = {
    exports: {},
    module: { exports: {} },
    console,
    process: { env },
    require: (id) => {
      if (id === '@ai-sdk/gateway') {
        return {
          gateway: (modelId) => {
            gatewayCalls.push(modelId)
            return { provider: 'ai-gateway', modelId }
          },
        }
      }
      if (id === '@ai-sdk/openai') {
        return {
          createOpenAI: (opts) => (modelId) => {
            openaiCalls.push({ apiKey: opts?.apiKey, modelId })
            return { provider: 'openai', apiKey: opts?.apiKey, modelId }
          },
        }
      }
      if (id === '@/lib/pandev-ai.mjs') {
        return {
          extractClaimsWithPanDev,
          hasPanDevTextFallback,
        }
      }
      return {}
    },
  }
  context.exports = context.module.exports
  vm.runInNewContext(compiled, context)
  return {
    mod: context.module.exports,
    gatewayCalls,
    openaiCalls,
  }
}

test('PanDev text-only fallback sends OpenAI-compatible request with model auto, thinking disabled, and ignores reasoning_content', async () => {
  const captured = []
  const fakeFetch = async (url, init) => {
    captured.push({ url: String(url), init })
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              reasoning_content: '{"company":"WRONG_REASONING_CO","role":"Wrong Role"}',
              content: JSON.stringify({
                company: 'Acme Cloud Systems',
                role: 'Platform Engineer',
                salary: '$140,000/year',
                location: 'Remote',
                contactMethod: 'Email',
                applicationPath: 'Official careers page',
                recruiterName: 'Alex Rivera',
                recruiterEmail: 'alex@acmecloud.example',
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const claims = await extractClaimsWithPanDev(
    {
      text: 'Acme Cloud Systems is hiring a Platform Engineer ($140,000/year, Remote). Apply via official careers page or email alex@acmecloud.example.',
      location: 'Remote',
    },
    {
      env: { PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: fakeFetch,
    },
  )

  assert.equal(captured.length, 1)
  assert.equal(captured[0].url, `${DEFAULT_PANDEV_API_BASE}/chat/completions`)
  assert.equal(captured[0].init.method, 'POST')
  assert.equal(captured[0].init.redirect, 'manual')
  assert.equal(captured[0].init.headers.Authorization, 'Bearer pandev-test-key')

  const body = JSON.parse(captured[0].init.body)
  assert.equal(body.model, PANDEV_MODEL)
  assert.equal(body.model, 'auto')
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false })
  assert.equal(body.tools, undefined)
  assert.equal(body.tool_choice, undefined)
  assert.ok(Array.isArray(body.messages))
  assert.ok(body.messages.every((m) => typeof m.content === 'string'))

  assert.ok(claims)
  assert.equal(claims.company, 'Acme Cloud Systems')
  assert.equal(claims.role, 'Platform Engineer')
  assert.equal(claims.salary, '$140,000/year')
  assert.equal(claims.recruiterName, 'Alex Rivera')
  assert.equal(claims.recruiterEmail, 'alex@acmecloud.example')
})

test('PanDev respects custom PANDEV_API_BASE and strips trailing slashes', () => {
  assert.equal(getPanDevApiBase({}), 'https://llmrouter.boyemma.com/v1')
  assert.equal(
    getPanDevApiBase({ PANDEV_API_BASE: 'https://custom.pandev.example/v1///' }),
    'https://custom.pandev.example/v1',
  )
})

test('primary AI Gateway, MODEL_PROVIDER_KEY, and BYOK take precedence over PanDev fallback', async () => {
  let fetchCalled = 0
  const spyFetch = async () => {
    fetchCalled += 1
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"company":"PanDevCo"}' } }] }), { status: 200 })
  }

  // 1. AI Gateway configured -> hasHireProofModelProvider is true, PanDev is NOT called
  const gw = await loadAiModelModule({
    AI_GATEWAY_API_KEY: 'gw-test-key',
    PANDEV_API_KEY: 'pandev-test-key',
  })
  assert.equal(gw.mod.hasHireProofModelProvider(), true)
  assert.equal(gw.mod.getHireProofModel().provider, 'ai-gateway')
  const gwFallback = await gw.mod.extractClaimsWithPanDevFallback(
    { text: 'Software Engineer at Example Corp' },
    { env: { AI_GATEWAY_API_KEY: 'gw-test-key', PANDEV_API_KEY: 'pandev-test-key' }, fetchImpl: spyFetch },
  )
  assert.equal(gwFallback, null)
  assert.equal(fetchCalled, 0)

  // 2. MODEL_PROVIDER_KEY configured -> hasHireProofModelProvider is true, PanDev is NOT called
  const mp = await loadAiModelModule({
    MODEL_PROVIDER_KEY: 'sk-platform-test-key',
    PANDEV_API_KEY: 'pandev-test-key',
  })
  assert.equal(mp.mod.hasHireProofModelProvider(), true)
  const mpFallback = await mp.mod.extractClaimsWithPanDevFallback(
    { text: 'Software Engineer at Example Corp' },
    { env: { MODEL_PROVIDER_KEY: 'sk-platform-test-key', PANDEV_API_KEY: 'pandev-test-key' }, fetchImpl: spyFetch },
  )
  assert.equal(mpFallback, null)
  assert.equal(fetchCalled, 0)

  // 3. Owner BYOK key configured -> PanDev is NEVER called even when primaryFailed is true
  const byokFallback = await mp.mod.extractClaimsWithPanDevFallback(
    { text: 'Software Engineer at Example Corp' },
    {
      modelProviderKey: 'sk-owner-byok-key',
      primaryFailed: true,
      env: { PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: spyFetch,
    },
  )
  assert.equal(byokFallback, null)
  assert.equal(fetchCalled, 0)

  // 4. Platform fallback explicitly disabled (e.g. demo mode / kill switch / REQUIRE_BYOK_FOR_LIVE_API)
  const disabledFallback = await mp.mod.extractClaimsWithPanDevFallback(
    { text: 'Software Engineer at Example Corp' },
    {
      allowPlatformFallback: false,
      env: { PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: spyFetch,
    },
  )
  assert.equal(disabledFallback, null)
  assert.equal(fetchCalled, 0)
})

test('PanDev text-only fallback runs when primary keys are absent or primary fails on text-only input', async () => {
  let fetchCalled = 0
  const spyFetch = async () => {
    fetchCalled += 1
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: '```json\n{"company":"Northstar Labs","role":"QA Engineer","salary":"$90,000/year","location":"Remote","contactMethod":"Email","applicationPath":"Official careers page"}\n```',
            },
          },
        ],
      }),
      { status: 200 },
    )
  }

  const { mod } = await loadAiModelModule({ PANDEV_API_KEY: 'pandev-test-key' })
  // Primary provider check MUST remain false when only PanDev is configured (blocks tool-calling loops)
  assert.equal(mod.hasHireProofModelProvider(), false)
  assert.equal(mod.getModelProviderStatus().panDevTextFallback, true)

  const claims = await mod.extractClaimsWithPanDevFallback(
    { text: 'Northstar Labs is hiring a QA Engineer for $90,000/year remote.' },
    { env: { PANDEV_API_KEY: 'pandev-test-key' }, fetchImpl: spyFetch },
  )
  assert.equal(fetchCalled, 1)
  assert.equal(claims.company, 'Northstar Labs')
  assert.equal(claims.role, 'QA Engineer')

  // Also runs when primary is configured but failed on a text-only call
  const recovered = await mod.extractClaimsWithPanDevFallback(
    { text: 'Northstar Labs is hiring a QA Engineer for $90,000/year remote.' },
    {
      primaryFailed: true,
      env: { AI_GATEWAY_API_KEY: 'gw-key', PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: spyFetch,
    },
  )
  assert.equal(fetchCalled, 2)
  assert.equal(recovered.company, 'Northstar Labs')
})

test('tool-calling and vision/image inputs are NEVER routed to PanDev', async () => {
  let fetchCalled = 0
  const spyFetch = async () => {
    fetchCalled += 1
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"company":"ShouldNotRun"}' } }] }), { status: 200 })
  }

  // Direct completion refuses image flag and tools
  assert.equal(
    await callPanDevTextCompletion({
      prompt: 'Extract claims',
      hasImage: true,
      env: { PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: spyFetch,
    }),
    null,
  )
  assert.equal(
    await callPanDevTextCompletion({
      prompt: 'Investigate company',
      tools: { search_company: {} },
      env: { PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: spyFetch,
    }),
    null,
  )

  // Claim extraction refuses image inputs
  const imageInput = {
    text: 'Hiring Software Engineer at Acme',
    image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  }
  assert.equal(
    await extractClaimsWithPanDev(imageInput, { env: { PANDEV_API_KEY: 'pandev-test-key' }, fetchImpl: spyFetch }),
    null,
  )

  const { mod } = await loadAiModelModule({ PANDEV_API_KEY: 'pandev-test-key' })
  assert.equal(
    await mod.extractClaimsWithPanDevFallback(imageInput, {
      env: { PANDEV_API_KEY: 'pandev-test-key' },
      fetchImpl: spyFetch,
    }),
    null,
  )
  assert.equal(fetchCalled, 0)
})

test('falls back cleanly to regex extractClaimsFromText when PanDev is absent, errors, redirects, or returns invalid JSON', async () => {
  const sampleInput = {
    text: 'Remote frontend intern at Apex Hiring. PHP 80,000/week. No interview required. Apply by Telegram only.',
    location: 'Philippines',
  }

  // 1. PANDEV_API_KEY absent -> no fetch, returns null
  let fetchCalled = 0
  const noKey = await extractClaimsWithPanDev(sampleInput, {
    env: {},
    fetchImpl: async () => {
      fetchCalled += 1
      return new Response('{}')
    },
  })
  assert.equal(noKey, null)
  assert.equal(fetchCalled, 0)

  // 2. HTTP 500 error -> returns null
  const serverError = await extractClaimsWithPanDev(sampleInput, {
    env: { PANDEV_API_KEY: 'pandev-test-key' },
    fetchImpl: async () => new Response('upstream error', { status: 500 }),
  })
  assert.equal(serverError, null)

  // 3. HTTP 302 redirect -> returns null without following redirect
  const redirectRes = await extractClaimsWithPanDev(sampleInput, {
    env: { PANDEV_API_KEY: 'pandev-test-key' },
    fetchImpl: async () => new Response('', { status: 302, headers: { location: 'https://evil.example' } }),
  })
  assert.equal(redirectRes, null)

  // 4. Malformed JSON / reasoning-only response -> returns null
  const reasoningOnly = await extractClaimsWithPanDev(sampleInput, {
    env: { PANDEV_API_KEY: 'pandev-test-key' },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { reasoning_content: '{"company":"Ignored"}', content: '' } }],
        }),
        { status: 200 },
      ),
  })
  assert.equal(reasoningOnly, null)
  assert.equal(parsePanDevClaimsJson('not json at all', sampleInput), null)

  // 5. Network failure -> returns null
  const netError = await extractClaimsWithPanDev(sampleInput, {
    env: { PANDEV_API_KEY: 'pandev-test-key' },
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED')
    },
  })
  assert.equal(netError, null)

  // Regex fallback recovers structured claims deterministically
  const regexClaims = extractClaimsFromText(sampleInput)
  assert.equal(regexClaims.company, 'Apex Hiring')
  assert.equal(regexClaims.role, 'Frontend Intern')
  assert.equal(regexClaims.salary, 'PHP 80,000/week')
  assert.equal(regexClaims.contactMethod, 'Telegram')
  assert.equal(regexClaims.applicationPath, 'No interview mentioned')
})

test('audit routes wire PanDev strictly for text-only claim extraction while preserving guardrails', async () => {
  const uiRoute = await fs.readFile(new URL('../app/api/audit/route.ts', import.meta.url), 'utf8')
  const v1Route = await fs.readFile(new URL('../app/api/v1/audit/route.ts', import.meta.url), 'utf8')
  const envExample = await fs.readFile(new URL('../.env.example', import.meta.url), 'utf8')

  // Both routes wire PanDev fallback into extractClaims before regex extractClaimsFromText
  assert.match(uiRoute, /extractClaimsWithPanDevFallback/)
  assert.match(uiRoute, /!validated\.image && hasPanDevTextFallback\(\)/)
  assert.match(uiRoute, /extractClaimsFromText\(input\)/)
  assert.match(uiRoute, /validateMutationOrigin\(request\)/)
  assert.match(uiRoute, /checkRateLimit\(`audit_ui:/)
  assert.match(uiRoute, /PUBLIC_LIVE_AUDIT_ENABLED/)
  assert.match(uiRoute, /checkProviderCostGuard\('model'\)/)
  // Tool-calling agent loop stays gated by modelAllowed (primary providers only)
  assert.match(uiRoute, /if \(hasCompany && liveSearchAllowed && modelAllowed\)/)

  assert.match(v1Route, /extractClaimsWithPanDevFallback/)
  assert.match(v1Route, /!modelProviderKey && !input\.image && hasPanDevTextFallback\(\)/)
  assert.match(v1Route, /extractClaimsFromText\(input\)/)
  assert.match(v1Route, /checkProviderCostGuard\('model'\)/)
  // Tool-calling agent loop stays gated by modelAvailable (primary providers only)
  assert.match(v1Route, /if \(hasCompany && liveSearchAllowed && modelAvailable\)/)

  // Env vars documented
  assert.match(envExample, /PANDEV_API_KEY=/)
  assert.match(envExample, /PANDEV_API_BASE=https:\/\/llmrouter\.boyemma\.com\/v1/)
})
