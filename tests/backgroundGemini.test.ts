import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyGeminiRestError,
  classifyThrownGeminiError,
  GEMINI_INTERACTIONS_ENDPOINT,
  runGeminiRestTurn,
  testGeminiRestApiKey,
} from '../src/background/geminiRest.ts';
import {
  maskApiKey,
  normalizeExtensionModel,
  redactPotentialSecrets,
  validateApiKeyFormat,
} from '../src/background/storage.ts';
import {DEFAULT_SCORING_WEIGHTS} from '../src/config/preferencePresets.ts';
import {DEMO_LAPTOP_TABS, extractDemoProductFixture} from '../src/demo/demoFixtures.ts';
import {runBuyWiseAgentLoop} from '../src/services/agent/agentLoop.ts';
import {fail, ok} from '../src/services/tools/types.ts';

function makeSseResponse(frames: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(`${frame}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: {'Content-Type': 'text/event-stream; charset=utf-8'},
  });
}

test('storage helpers validate, mask, normalize model, and redact potential API keys', () => {
  assert.equal(validateApiKeyFormat('').ok, false);
  assert.equal(validateApiKeyFormat('short').ok, false);
  assert.equal(validateApiKeyFormat('mock test key with spaces 123456').ok, false);

  const mockFormattedKey = 'mock-test-key-for-unit-tests-1234567890';
  const valid = validateApiKeyFormat(`  ${mockFormattedKey}  `);
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.apiKey, mockFormattedKey);
    assert.equal(maskApiKey(valid.apiKey), '••••7890');
    assert.equal(maskApiKey(valid.apiKey)?.includes('mock-test'), false);
  }

  assert.equal(normalizeExtensionModel('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
  assert.equal(normalizeExtensionModel('unknown-model'), 'gemini-helium');

  const syntheticRedactionSample = ['AI', 'za', 'Sy', 'FakeSecretValueThatMustBeRedacted99'].join('');
  const redacted = redactPotentialSecrets(
    `Failed with key ${syntheticRedactionSample} in message`
  );
  assert.equal(redacted.includes('FakeSecretValue'), false);
  assert.match(redacted, /\[REDACTED_KEY\]/);
});

test('error classifiers produce clear user-facing errors for invalid keys, quota, model 404, network, and timeout', () => {
  const invalid401 = classifyGeminiRestError(401, 'PERMISSION_DENIED');
  assert.equal(invalid401.code, 'API_KEY_INVALID');
  assert.match(invalid401.message, /Settings/i);

  const invalid400 = classifyGeminiRestError(400, '{"error":{"status":"INVALID_ARGUMENT","message":"API key not valid"}}');
  assert.equal(invalid400.code, 'API_KEY_INVALID');

  const quota = classifyGeminiRestError(429, 'RESOURCE_EXHAUSTED quota exceeded');
  assert.equal(quota.code, 'RATE_LIMITED');
  assert.match(quota.message, /quota|rate limit/i);

  const notFound = classifyGeminiRestError(404, 'NOT_FOUND');
  assert.equal(notFound.code, 'MODEL_NOT_FOUND');
  assert.match(notFound.message, /Settings/i);

  const unavailable = classifyGeminiRestError(503, 'UNAVAILABLE');
  assert.equal(unavailable.code, 'UPSTREAM_UNAVAILABLE');
  assert.equal(unavailable.retryable, true);

  const netErr = classifyThrownGeminiError(new TypeError('Failed to fetch'), false);
  assert.equal(netErr.code, 'NETWORK_ERROR');
  assert.match(netErr.message, /generativelanguage\.googleapis\.com/i);

  const timeoutErr = classifyThrownGeminiError(new Error('abort'), true);
  assert.equal(timeoutErr.code, 'TIMEOUT');

  const cancelErr = classifyThrownGeminiError(new DOMException('Cancelled', 'AbortError'), false);
  assert.equal(cancelErr.code, 'CANCELLED');
});

test('runGeminiRestTurn sends x-goog-api-key header (never in URL) and parses SSE tool calls & text deltas', async () => {
  let seenUrl = '';
  let seenHeaderKey: string | null = null;
  let seenBody: Record<string, unknown> | null = null;

  const mockFetch: typeof fetch = async (input, init) => {
    seenUrl = String(input);
    seenHeaderKey = new Headers(init?.headers).get('x-goog-api-key');
    seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return makeSseResponse([
      'data: {"event_type":"step.start","step":{"type":"function_call","id":"c1","name":"extract_product_details","arguments":{"tabId":9101}}}',
      'data: {"event_type":"step.stop","step":{"type":"function_call","id":"c1","name":"extract_product_details","arguments":{"tabId":9101}}}',
      'data: {"event_type":"step.delta","delta":{"type":"text","text":"Working"}}',
      'data: {"event_type":"interaction.completed","interaction":{"id":"int-1","status":"requires_action"}}',
    ]);
  };

  const mockKey = 'mock-header-test-key-1234567890abcdef';
  const events: string[] = [];
  const res = await runGeminiRestTurn({
    apiKey: mockKey,
    model: 'gemini-helium',
    request: {
      input: [{type: 'user_input', content: [{type: 'text', text: 'Hi'}]}],
      systemInstruction: 'sys',
      tools: [],
    },
    signal: new AbortController().signal,
    fetchImpl: mockFetch,
    onEvent: (ev) => events.push(ev.type),
  });

  assert.equal(seenUrl, `${GEMINI_INTERACTIONS_ENDPOINT}?alt=sse`);
  assert.equal(seenUrl.includes(mockKey), false);
  assert.equal(seenHeaderKey, mockKey);
  assert.equal((seenBody as Record<string, unknown> | null)?.store, false);
  assert.equal((seenBody as Record<string, unknown> | null)?.stream, true);
  assert.equal(res.id, 'int-1');
  assert.equal(res.steps.length, 2);
  assert.equal(res.steps[0].type, 'function_call');
  assert.equal(res.steps[1].type, 'model_output');
  assert.equal(res.outputText, 'Working');
  assert.deepEqual(events, ['turn_start', 'tool_call_detected', 'output_progress', 'turn_complete']);
});

test('testGeminiRestApiKey validates key and reports clear failure on rejected key', async () => {
  const okRes = await testGeminiRestApiKey({
    apiKey: 'mock-valid-test-key-1234567890abcdef',
    model: 'gemini-helium',
    fetchImpl: async () => new Response(JSON.stringify({id: 'ok-1'}), {status: 200}),
  });
  assert.equal(okRes.ok, true);

  const badMockKey = 'mock-bad-test-key-1234567890abcdef';
  const badRes = await testGeminiRestApiKey({
    apiKey: badMockKey,
    model: 'gemini-helium',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({error: {code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid'}}),
        {status: 400}
      ),
  });
  assert.equal(badRes.ok, false);
  if (!badRes.ok) {
    assert.equal(badRes.code, 'API_KEY_INVALID');
    assert.equal(badRes.message.includes(badMockKey), false);
  }
});

test('multi-turn runBuyWiseAgentLoop works end-to-end directly over runGeminiRestTurn with full history', async () => {
  let callIndex = 0;
  const capturedInputs: unknown[] = [];

  const mockFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {input: unknown[]};
    capturedInputs.push(body.input);
    callIndex += 1;

    if (callIndex === 1) {
      return makeSseResponse([
        'data: {"event_type":"interaction.completed","interaction":{"id":"t1","status":"requires_action","steps":[{"type":"function_call","id":"fc1","name":"extract_product_details","arguments":{"tabId":9101}},{"type":"function_call","id":"fc2","name":"extract_product_details","arguments":{"tabId":9102}}]}}',
      ]);
    }
    if (callIndex === 2) {
      return makeSseResponse([
        'data: {"event_type":"interaction.completed","interaction":{"id":"t2","status":"requires_action","steps":[{"type":"function_call","id":"fc3","name":"compare_products","arguments":{"tabIds":[9101,9102],"budgetInr":60000}}]}}',
      ]);
    }
    const finalJson = JSON.stringify({
      recommendedTabId: 9101,
      recommendedTitle: 'SwiftBook 14 Laptop (Ryzen 7, 16GB RAM, 512GB SSD)',
      siteName: 'Amazon India',
      headline: 'SwiftBook 14 fits under ₹60,000',
      summary: 'Lower price and higher rating within budget.',
      budgetStatus: 'within_budget',
      costConfidence: 'complete',
      keyReasons: ['Price is ₹54,990 with free delivery.'],
      tradeOffs: ['512 GB SSD vs 1 TB SSD on WorkMate Air 15.'],
      missingDataCaveats: [],
      confidenceNote: 'Grounded in extracted tool results.',
    });
    return makeSseResponse([
      `data: {"event_type":"interaction.completed","interaction":{"id":"t3","status":"completed","output_text":${JSON.stringify(finalJson)},"steps":[]}}`,
    ]);
  };

  const result = await runBuyWiseAgentLoop({
    selectedTabs: DEMO_LAPTOP_TABS,
    budgetInr: 60000,
    preferencesText: 'Best value laptop',
    presetId: 'best_value',
    weights: DEFAULT_SCORING_WEIGHTS,
    modelClient: {
      createTurn: (req) =>
        runGeminiRestTurn({
          apiKey: 'mock-loop-test-key-1234567890abcdef',
          model: 'gemini-helium',
          request: req,
          signal: req.signal ?? new AbortController().signal,
          fetchImpl: mockFetch,
          onEvent: (ev) => req.onStreamEvent?.(ev),
        }),
    },
    extractProductDetailsOverride: async (tabId) => {
      const fixture = extractDemoProductFixture(tabId);
      return fixture ? ok({product: fixture}) : fail('TAB_NOT_FOUND', `Missing ${tabId}`);
    },
  });

  assert.equal(result.status, 'completed');
  assert.equal(callIndex, 3);
  assert.ok((capturedInputs[1] as unknown[]).length > (capturedInputs[0] as unknown[]).length);
  assert.ok((capturedInputs[2] as unknown[]).length > (capturedInputs[1] as unknown[]).length);
  assert.equal(result.recommendation?.recommendedTabId, 9101);
});

test('runGeminiRestTurn preserves function_call and thought_signature when step.stop omits step and interaction.completed omits steps', async () => {
  const mockFetch: typeof fetch = async () =>
    makeSseResponse([
      'data: {"event_type":"step.start","index":0,"step":{"type":"thought"}}',
      'data: {"event_type":"step.delta","index":0,"delta":{"type":"thought_signature","signature":"sig-real-sse"}}',
      'data: {"event_type":"step.stop","index":0}',
      'data: {"event_type":"step.start","index":1,"step":{"type":"function_call","id":"fc-1","name":"extract_product_details","arguments":{}}}',
      'data: {"event_type":"step.delta","index":1,"delta":{"type":"arguments_delta","arguments":"{\\"tab"}}',
      'data: {"event_type":"step.delta","index":1,"delta":{"type":"arguments_delta","arguments":"Id\\":9101}"}}',
      'data: {"event_type":"step.stop","index":1}',
      'data: {"event_type":"step.start","index":2,"step":{"type":"function_call","id":"fc-2","name":"extract_product_details","arguments":{"tabId":9102}}}',
      'data: {"event_type":"step.stop","index":2}',
      'data: {"event_type":"interaction.completed","interaction":{"id":"int-real","status":"requires_action"}}',
    ]);

  const detected: string[] = [];
  const res = await runGeminiRestTurn({
    apiKey: 'mock-sse-test-key-1234567890abcdef',
    model: 'gemini-3.5-flash-lite',
    request: {
      input: [{type: 'user_input', content: [{type: 'text', text: 'Compare'}]}],
      systemInstruction: 'sys',
      tools: [],
    },
    signal: new AbortController().signal,
    fetchImpl: mockFetch,
    onEvent: (ev) => {
      if (ev.type === 'tool_call_detected') detected.push(`${ev.id}:${ev.name}`);
    },
  });

  assert.equal(res.id, 'int-real');
  assert.equal(res.steps.length, 3);
  assert.equal(res.steps[0].type, 'thought');
  assert.equal((res.steps[0] as {signature?: string}).signature, 'sig-real-sse');
  assert.equal(res.steps[1].type, 'function_call');
  assert.deepEqual((res.steps[1] as {arguments?: Record<string, unknown>}).arguments, {tabId: 9101});
  assert.equal(res.steps[2].type, 'function_call');
  assert.deepEqual((res.steps[2] as {arguments?: Record<string, unknown>}).arguments, {tabId: 9102});
  assert.deepEqual(detected, ['fc-1:extract_product_details', 'fc-2:extract_product_details']);
});

test('agent loop omits responseFormat on tool-gathering turns and nudges extraction if model skips tools on turn 1', async () => {
  const seenResponseFormats: Array<boolean> = [];
  const seenLastUserTexts: string[] = [];
  let turn = 0;

  const result = await runBuyWiseAgentLoop({
    selectedTabs: DEMO_LAPTOP_TABS,
    budgetInr: 55000,
    preferencesText: 'Best value',
    presetId: 'best_value',
    weights: DEFAULT_SCORING_WEIGHTS,
    modelClient: {
      async createTurn(req) {
        turn += 1;
        seenResponseFormats.push(Boolean(req.responseFormat));
        const lastInput = req.input[req.input.length - 1];
        if (lastInput?.type === 'user_input' && Array.isArray(lastInput.content)) {
          const textBlock = lastInput.content.find((c) => c.type === 'text') as {text?: string} | undefined;
          seenLastUserTexts.push(textBlock?.text ?? '');
        } else {
          seenLastUserTexts.push('');
        }

        if (turn === 1) {
          // Simulate gemini-3.5-flash-lite skipping tools and prematurely returning a tabId
          return {
            id: 'premature-1',
            model: 'gemini-3.5-flash-lite',
            status: 'completed',
            steps: [],
            outputText: JSON.stringify({
              recommendedTabId: 9101,
              recommendedTitle: 'Premature pick',
              siteName: 'Amazon India',
              headline: 'Picked too early',
              summary: 'Did not call extract tool yet',
              budgetStatus: 'unknown',
              costConfidence: 'unavailable',
              keyReasons: [],
              tradeOffs: [],
              missingDataCaveats: [],
              confidenceNote: '',
            }),
          };
        }
        if (turn === 2) {
          return {
            id: 'ext-2',
            model: 'gemini-3.5-flash-lite',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'function_call', id: 'e1', name: 'extract_product_details', arguments: {tabId: 9101}},
              {type: 'function_call', id: 'e2', name: 'extract_product_details', arguments: {tabId: 9102}},
            ],
          };
        }
        if (turn === 3) {
          return {
            id: 'cmp-3',
            model: 'gemini-3.5-flash-lite',
            status: 'requires_action',
            outputText: null,
            steps: [
              {type: 'function_call', id: 'c1', name: 'compare_products', arguments: {tabIds: [9101, 9102], budgetInr: 55000}},
            ],
          };
        }
        return {
          id: 'final-4',
          model: 'gemini-3.5-flash-lite',
          status: 'completed',
          steps: [],
          outputText: JSON.stringify({
            recommendedTabId: 9101,
            recommendedTitle: 'SwiftBook 14 Laptop (Ryzen 7, 16GB RAM, 512GB SSD)',
            siteName: 'Amazon India',
            headline: 'SwiftBook 14 fits under ₹55,000',
            summary: 'Extracted and compared both laptops cleanly.',
            budgetStatus: 'within_budget',
            costConfidence: 'complete',
            keyReasons: ['Price is ₹54,990 with free delivery.'],
            tradeOffs: [],
            missingDataCaveats: [],
            confidenceNote: 'Grounded in extracted tool results.',
          }),
        };
      },
    },
    extractProductDetailsOverride: async (tabId) => {
      const fixture = extractDemoProductFixture(tabId);
      return fixture ? ok({product: fixture}) : fail('TAB_NOT_FOUND', `Missing ${tabId}`);
    },
  });

  assert.equal(result.status, 'completed');
  assert.equal(result.extractedProducts.length, 2);
  assert.equal(result.recommendation?.recommendedTabId, 9101);
  // Turn 1 (initial), Turn 2 (extraction retry), Turn 3 (compare) must NOT force responseFormat.
  // Turn 4 (all tabs extracted + compared) attaches responseFormat.
  assert.deepEqual(seenResponseFormats, [false, false, false, true]);
  assert.match(seenLastUserTexts[1], /NOT called extract_product_details/i);
});
