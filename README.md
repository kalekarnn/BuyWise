<p align="center">
  <img src="public/icons/icon-128.png" alt="BuyWise Agent logo" width="96" height="96" />
</p>

<h1 align="center">BuyWise Agent</h1>

**BuyWise Agent** is a standalone **Manifest V3 Chrome extension** (React 19, TypeScript, Vite, Tailwind CSS v4) that compares products across open **Amazon India** and **Flipkart** tabs using a real multi-turn **Gemini Flash** tool-calling loop, category-aware attribute extraction, deterministic cost/scoring calculations, live activity streaming, and evidence-grounded recommendation validation.

**No local backend server, `.env` file, `ALLOWED_ORIGINS`, or `npm run dev` is required for normal extension use.** Enter your own Gemini API key once in the extension's **Settings** screen — it is stored locally inside Chrome (`chrome.storage.local`) and requests go directly from the MV3 background service worker to `https://generativelanguage.googleapis.com/v1beta/interactions`.

---

## Architecture (Standalone Chrome Extension)

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Chrome Side Panel (chrome-extension/sidepanel.html — React 19 + TW v4)  │
│  ├─ Products tab: live chrome.tabs discovery for Amazon IN & Flipkart   │
│  ├─ Category & preferences: Auto-detect / override (Electronics,        │
│  │   Clothing, Footwear, Home & kitchen, Beauty & personal care,        │
│  │   Sports & fitness, General) + presets & budget                      │
│  ├─ Settings screen: enter, update, test & remove Gemini API key        │
│  ├─ Activity timeline: smart extraction stages, Retry Extraction,       │
│  │                     tool calls, args, expandable results, errors,    │
│  │                     & per-turn token usage summary (API vs est.)     │
│  └─ Recommendation: verified card, validation check, scoring breakdown, │
│                     comparison table (links + timestamps + variants)    │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ chrome.runtime Port & sendMessage
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ MV3 Background Service Worker (chrome-extension/background.js)          │
│  ├─ Reads user API key & model from chrome.storage.local                │
│  ├─ Sends direct SSE requests using x-goog-api-key header               │
│  ├─ Applies max_output_tokens & exponential backoff (429/500/502/503)   │
│  ├─ Parses usageMetadata & streams non-reasoning progress/Stop cancel   │
│  └─ Classifies invalid keys, quota limits, 404s, timeouts, net errors   │
└───────────────────────────────┬─────────────────────────────────────────┘
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Google Gemini Interactions REST API                                     │
│ https://generativelanguage.googleapis.com/v1beta/interactions           │
│ (gemini-helium default, or gemini-3.5-flash-lite)                       │
└─────────────────────────────────────────────────────────────────────────┘
```

### Key Directories

| Path | Responsibility |
| --- | --- |
| `public/manifest.json` | Manifest V3 config (`sidePanel`, `scripting`, `storage`, Amazon India, Flipkart, and Gemini API host permissions) |
| `src/background/serviceWorker.ts` | Opens side panel, handles Settings CRUD/test messages, and streams Gemini turns over a runtime `Port` |
| `src/background/geminiRest.ts` | Direct Gemini Interactions REST streaming client, `usageMetadata` parser, `max_output_tokens`, jittered backoff (429/500/502/503), key tester, and secret-redacting error classifier |
| `src/background/storage.ts` | `chrome.storage.local` helpers for key validation, masking (`••••abcd`), and model preference |
| `src/components/SettingsScreen.tsx` | In-panel Settings screen to enter, update, test, and remove your Gemini API key and choose the model |
| `src/components/TokenUsageSummaryPanel.tsx` | Compact token usage summary (API `usageMetadata` vs `chars/4` estimate) with expandable per-turn breakdown |
| `src/config/supportedSites.ts` | Amazon India and Flipkart domain & product URL matchers |
| `src/config/categories.ts` | Category detection, attribute definitions, compatibility check & category presets |
| `src/config/preferencePresets.ts` | Decision presets, weight metadata, normalization helpers |
| `src/services/tabs.ts` | Live `chrome.tabs` discovery & lifecycle listeners |
| `src/services/extractors/` | 4-stage Smart Product Extractor with dedicated Amazon India (`amazonAdapter.ts`, `amazonInAdapter.ts`) and Flipkart (`flipkartAdapter.ts`) adapters, `smartDomPipeline.ts`, `siteSelectors.ts`, `attributeNormalizer.ts`, `shared.ts` |
| `src/services/tools/` | Eight typed custom tools (including `deep_extract_product_details`) with schemas & deterministic math |
| `src/services/agent/` | Multi-turn loop, `contextOptimizer.ts` (tool payload compaction & token tracking), declarations, prompts, scope validator, background Port client, schema retry |
| `src/demo/` | Synthetic product fixtures & scripted turn driver used strictly by automated tests |
| `scripts/package-extension.mjs` | Packages clean `chrome-extension/` folder + `buywise-chrome-extension.zip` + manifest & security audits |
| `tests/` | 77 unit & integration tests (`extraction`, `smartExtraction`, `amazonAdapter`, `flipkartAdapter`, `agentLoop`, `decisionMaking`, `edgeCases`, `categories`, `backgroundGemini`, `tokenOptimization`) |

*(Note: `server.ts` remains in the repo only for the optional AI Studio web preview iframe, where `chrome.storage.local` is unavailable. Normal Chrome extension usage never connects to `localhost:3000`.)*

---

## Install & Run the Chrome Extension (No Local Server Needed)

1. Download and unzip **`buywise-chrome-extension.zip`** (or run `npm install && npm run build` to build `chrome-extension/` locally).
2. Open `chrome://extensions` in Google Chrome (116+).
3. Toggle **Developer mode** ON (top right).
4. Click **Load unpacked** and select the **`chrome-extension/`** folder (the folder containing `manifest.json`, `sidepanel.html`, `background.js`, `assets/`, and `icons/`).
   - **Important:** Select `chrome-extension/`, not `dist/` or the repository root.
5. Click the **BuyWise Agent** toolbar icon to open the side panel.
6. Click the **Settings** (gear) icon in the top-right corner, paste your Gemini API key from Google AI Studio, click **Test key** (optional), and click **Save key**.
7. Open 2+ product detail pages on **Amazon India** (`amazon.in/dp/...`) or **Flipkart** (`flipkart.com/.../p/itm...`), select them, confirm or override the category, set your budget/preferences, and click **Start comparison**.

---

## Build, Test, and Lint Commands (Developers)

```bash
npm install     # Install dependencies
npm run test    # Run all unit & integration tests via Node test runner + tsx
npm run lint    # Strict TypeScript check (tsc --noEmit)
npm run build   # Builds dist/, packages chrome-extension/, audits manifest & secrets, creates buywise-chrome-extension.zip
```

*(Optional web preview only: `npm run dev` runs `server.ts` for testing inside a regular browser tab where `chrome.*` extension APIs are unavailable.)*

---

## Quick Test: Two Laptops or Two Pairs of Shoes

1. Save your Gemini API key in **Settings** (gear icon, top right).
2. **Test 1 — Two laptops:** Open two laptop product pages on Amazon India / Flipkart → click refresh → select both → confirm **Electronics** is detected → click **Start comparison**. Verify tool calls, seller/return policy, CPU/RAM/SSD/battery specs, and token usage summary.
3. **Test 2 — Two pairs of shoes:** Open two running-shoe tabs (with selected sizes/colors) → click refresh → select both → confirm **Footwear** (or override manually) → click **Start comparison**. Verify footwear attributes (`Size`, `Material`, `Closure`, `Sole`, `Intended use`), variant warnings, and the subjective-quality disclaimer.
4. **Test 3 — Unrelated categories:** Select one laptop tab and one shoe tab and click **Start comparison**. Confirm BuyWise warns that unrelated categories are not directly comparable and returns no misleading winner.

*(Automated offline tests in `tests/` exercise the same agent loop and tools using fixtures in `src/demo/` and `tests/fixtures/` via `npm run test`.)*

---

## Permissions & Privacy

| Permission | Why It Is Needed |
| --- | --- |
| `sidePanel` | Opens BuyWise Agent in Chrome's dedicated side panel |
| `scripting` | Injects read-only DOM extraction adapters **only** onto selected shopping tabs |
| `storage` | Stores your Gemini API key and model selection locally in `chrome.storage.local` |
| `https://*.amazon.in/*`, `https://*.flipkart.com/*` | Restricts tab access and extraction strictly to supported shopping domains |
| `https://generativelanguage.googleapis.com/*` | Allows the MV3 background service worker to call the official Gemini REST API directly |

- **No hardcoded keys:** No API key is ever hardcoded, bundled into `chrome-extension/`, written to logs, or placed in URL query strings (sent strictly in the `x-goog-api-key` header).
- **Masked display:** The Settings screen shows only `••••` + the last 4 characters of a saved key; raw keys are redacted from error messages.
- **No broad `"tabs"` permission:** Only user-selected tab metadata, normalized tool outputs, budget, and preferences are sent to Gemini.
- **Strict scope:** Out-of-scope `tabId`s and unknown tool names are rejected.

---

## Custom Tool Schemas (`src/services/tools/` & `src/services/agent/toolDeclarations.ts`)

| Tool Name | Key Inputs | Key Outputs | Notable Errors |
| --- | --- | --- | --- |
| `list_shopping_tabs` | `siteFilter?: 'amazon_in' \| 'flipkart'` | Scoped selected `tabs[]`, `totalSelectedInScope` | `INVALID_INPUT` |
| `extract_product_details` | `tabId` (int, in scope) | Normalized `Product` (`priceInr`, `deliveryFeeStatus`, `seller`, `returnPolicy`, `detectedCategory`, `categoryAttributes`, `selectedVariant`, `specifications`, `structuredAttributes`, `extractionReport`, `missingFields`, `extractedAt`) | `SCOPE_VIOLATION`, `TAB_NOT_FOUND`, `UNSUPPORTED_PAGE`, `ACCESS_RESTRICTED`, `EXTRACTION_FAILED` |
| `deep_extract_product_details` | `tabId`, `requiredAttributes?`, `maxInteractions?`, `skipInteraction?` | `product`, `report`, `attributes[]`, `discoveredSections[]`, `interactionSummary`, `stageLog[]`, `missingFields[]`, `conflicts[]`, `confidence`, `genericFallbackUsed`, `errors[]` | `SCOPE_VIOLATION`, `INVALID_INPUT`, `TAB_NOT_FOUND`, `UNSUPPORTED_PAGE`, `ACCESS_RESTRICTED`, `EXTRACTION_FAILED` |
| `inspect_product_specs` | `tabId`, `requiredSpecs: string[]` | `found[]`, `missing[]`, `totalRequested`, `totalFound`, optional `alreadyChecked` & `note` | `SCOPE_VIOLATION`, `INVALID_INPUT`, extraction codes |
| `calculate_total_cost` | `priceInr: number \| null`, `deliveryFeeInr?`, `deliveryFeeStatus?`, `additionalCosts?` | `basePriceInr`, `knownTotalInr`, `totalInr`, `isComplete`, `incompleteReasons[]` | `INVALID_INPUT` |
| `compare_products` | `tabIds?`, `budgetInr?`, `preferencesText?`, `categoryOverride?` | `activeCategory`, `areCategoriesComparable`, `categoryWarning`, `variantWarnings[]`, `costBreakdownsByTabId`, `budgetFitByTabId`, `rows[]`, `factualSummary[]` | `SCOPE_VIOLATION`, `INVALID_INPUT`, `INSUFFICIENT_PRODUCTS` |
| `score_product_fit` | `tabId`, `priorities?`, `weights?`, `presetId?`, `budgetInr?`, `categoryOverride?` | `category`, `subjectiveDisclaimer`, `scoreOutOf100`, `coveragePercent`, `isComplete`, `budgetStatus`, `components[]`, `missingData[]`, `tradeOffs[]`, `explanation` | `SCOPE_VIOLATION`, `INSUFFICIENT_PRODUCTS` |
| `validate_recommendation` | `recommendedTabId`, `claimedPriceInr?`, `claimedTotalCostInr?`, `claimedDeliveryFeeStatus?`, `claimedBudgetStatus?`, `claimedSpecs?`, `claimedPoints?` | `isValid`, `checks`, `issues[]`, `warnings[]`, `unsupportedClaims[]`, `expectedBudgetStatus` | `INVALID_INPUT` |

---

## Smart Multi-Stage Product Extractor (`src/services/extractors/`)

BuyWise uses a self-contained, MV3-safe 4-stage extraction pipeline (`runSmartDomExtractionInPage`) with site-specific selectors isolated in `siteSelectors.ts` and generic semantic fallback when site selectors miss:

1. **Stage 1 — Initial extraction:** JSON-LD structured data (`@graph` and `additionalProperty`), Open Graph/meta tags, and visible DOM product fields (title, brand, model, price, MRP, delivery, rating, reviews, availability, specs).
2. **Stage 2 — Dynamic section discovery:** Scans `aria-expanded="false"`, `aria-controls`, `[role="tab"]`, `<details>`, accordions, multilingual specification/detail labels, and hidden DOM containers.
3. **Stage 3 — Controlled safe page interaction:** Safely expands spec sections/tabs, scrolls incrementally for lazy-loaded content, observes updates via a scoped `MutationObserver` (always disconnected in `finally`), enforces interaction/time caps, and deduplicates clicks.
   - **Strict safety denylist:** Never clicks Add to Cart, Buy Now, checkout, payment, login/account, or form submit controls, and never bypasses CAPTCHA or authentication walls.
4. **Stage 4 — Deep extraction & normalization:** Reads tables, `<dl>` definition lists, key-value lists, expanded containers, and generic fallback blocks; canonicalizes cross-site names (e.g., `RAM Memory Installed Size` → `RAM`) and units (`5000mAh` → `5000 mAh`); detects conflicts instead of silently choosing one value; and marks each attribute with an honest verification status:
   - `Verified from visible page`
   - `Extracted from structured data`
   - `Extracted after expansion`
   - `Inferred normalization`
   - `Conflicting information`
   - `Not found`

### Supported Categories
`Electronics`, `Clothing`, `Footwear`, `Home & kitchen`, `Beauty & personal care`, `Sports & fitness`, and `General / Unknown` (auto-detected with manual override).

### Limitations
- **Host permissions scope:** Live extraction is currently restricted to **Amazon India** (`amazon.in`) and **Flipkart** (`flipkart.com`) product detail pages declared in `manifest.json`. Other shopping websites are rejected with `UNSUPPORTED_PAGE` rather than pretending support; the generic semantic fallback runs only when site selectors miss inside a permitted tab or test fixture.
- **No CAPTCHA/auth bypass:** Pages showing CAPTCHAs, sign-in walls, or access restrictions stop immediately with `ACCESS_RESTRICTED`.
- **Dynamic SPA fragility:** E-commerce sites periodically rename CSS classes or lazy-load specs via complex client interactions; use **Retry Extraction** in Agent Activity when a page loads slowly.
- **Test scope:** Automated tests verify extraction using representative `jsdom` fixtures (Amazon collapsed tech specs, Flipkart expandable specs, clothing tabs, footwear conflicts, already-visible specs, `MutationObserver` scroll lazy-loading, unsupported-site rejection + generic fallback, safety denylist, and CAPTCHA/login). Live browser GUI testing against real Amazon India/Flipkart sessions should be performed in Chrome after loading `chrome-extension/` unpacked.

---

## Dedicated Store Adapters & Smart Extraction Details

- **Amazon India (`src/services/extractors/amazonAdapter.ts`):** Inspects `#prodDetails` and `.a-expander-container` sections (including collapsed `.prodDetTable` rows without unnecessary clicking), alternative tables, detail bullets, and JSON-LD; preserves `originalLabel` and `sourceSection`; excludes feedback/CSRF rows; and falls back to expanding only empty collapsed headers.
- **Flipkart (`src/services/extractors/flipkartAdapter.ts`):** Handles the `"All details"` clipped accordion (`overflow: hidden`), nested `div` tabs (`Specifications`, `Description`, `Warranty`, `Manufacturer info`), `"Show More"` / `"See more"` controls, and `grid-formation` / `grid-formation-dynamic` pairs while preserving hidden/clipped attributes and flagging conflicts.

---

## Token Optimization & Usage Tracking (`src/services/agent/contextOptimizer.ts`)

BuyWise preserves the **complete chronological interaction history** on every turn while minimizing redundant input tokens sent to Gemini:

- **Compact model payloads:** Strips UI-only/duplicate fields (`extractionReport`, `stageLog`, `discoveredSections`, `interactionSummary`, `imageUrl`, duplicate `categoryAttributes`, `not_found` placeholders) from `function_result` steps sent to Gemini. The **full uncompacted payloads** remain visible in the Activity timeline.
- **Duplicate-extraction suppression:** Repeated `extract_product_details` / `deep_extract_product_details` calls on the same tab return a short stub instead of re-injecting identical product data.
- **Deterministic offloading:** Discount percentages, totals, sorting, conflicts, scoring, and validation run in TypeScript rather than consuming model tokens.
- **API vs. estimated tracking:** `TokenUsageSummaryPanel` displays cumulative and per-turn token metrics, clearly distinguishing actual Gemini `usageMetadata` from offline `chars/4` estimates.
- **Output caps & retry safeguards:** Sets task-appropriate `max_output_tokens` per turn and retries HTTP `429`/`500`/`502`/`503` with bounded exponential backoff + jitter (honoring `Retry-After`). Never retries `400`/`401`/`403`/`404`.

Measured 5-turn input token savings (offline `chars/4` estimate):

| Scenario | Baseline | Optimized | Reduction |
| --- | ---: | ---: | ---: |
| Laptop fixtures (`extract_product_details`) | 27,376 | 14,233 | **-48.0%** |
| Real Amazon + Flipkart HTML (`deep_extract_product_details`) | 83,964 | 17,660 | **-79.0%** |

---

## Agentic Loop — How It Works & Functions Called (`src/services/agent/agentLoop.ts`)

BuyWise runs a **real, multi-turn, stateless tool-calling loop** where Gemini decides which tools to call next based on the complete accumulated conversation and tool history (`store: false`).

### Visual Flow (for presentations)

```
User clicks "Start comparison"
        │
        ▼
buildInitialUserPrompt()  ──► initializes history = [user_input]
        │
        ▼
┌─────────────────── Loop: turn = 1 .. maxTurns (default: 8) ───────────────────┐
│                                                                               │
│  1. Check abort / remaining total timeout (120s) via createTurnAbortSignal()  │
│  2. inferRequestPurpose()  ──► selects turn purpose                           │
│  3. selectMaxOutputTokens() ──► sets task-appropriate output cap              │
│  4. estimateRequestInputTokens() ──► logs offline input estimate              │
│  5. modelClient.createTurn() ──► sends FULL history + system instruction      │
│                                  + tool schemas (+ JSON schema when ready)    │
│                                  └─ MV3 Worker: runGeminiRestTurn()           │
│                                     • buildInteractionsRequestBody()          │
│                                     • SSE streaming + x-goog-api-key header   │
│                                     • computeBackoffDelayMs() (429/500/502/503)
│                                     • extractGeminiUsageMetadata()            │
│  6. buildTokenUsageRecord() ──► records actual API usage vs estimate          │
│  7. Push returned model steps verbatim into history                           │
│                                                                               │
│        ┌── Model returned function_call step(s)? ─────────────────────┐       │
│        │ YES                                                       NO │       │
│        ▼                                                              ▼       │
│  For each call (can be multiple per turn):        extractCombinedModelText()  │
│   • buildToolActionSummary() ──► UI label                 │                   │
│   • executeAgentToolCall()                                ▼                   │
│       ├─ assertTabInScope()               validateStructuredRecommendation()  │
│       └─ runs real TS tool (extract,        ├─ Valid ──► return verdict       │
│          deep extract, inspect, cost,       ├─ No tools called on Turn 1 ──►  │
│          compare, score, or validate)       │  nudge once to extract first    │
│   • onActivity() ──► sends FULL payload     └─ Schema errors ──► retry ONCE   │
│     to UI Activity timeline                    with exact errors in history   │
│   • compactToolPayloadForModel() /                                            │
│     duplicate-extraction stub                                                 │
│   • Push function_result into history                                         │
│   • emitPartial() ──► live UI update                                          │
│        │                                                                      │
│        └──────────────────────► next turn ────────────────────────────────────┘
└───────────────────────────────────────────────────────────────────────────────┘
```

### Functions Called Inside the Loop

| Stage | Function | File | What It Does |
| --- | --- | --- | --- |
| **Setup** | `runBuyWiseAgentLoop()` | `src/services/agent/agentLoop.ts` | Orchestrates the entire multi-turn loop, timeouts, retries, state, and final output. |
| **Prompting** | `buildInitialUserPrompt()` | `src/services/agent/prompts.ts` | Builds the initial `user_input` containing selected tabs, budget, category, preset, weights, and priorities. |
| **Timeout / Cancel** | `createTurnAbortSignal()` | `src/services/agent/agentLoop.ts` | Combines user **Stop** cancellation with the per-turn (`35s`) and total (`120s`) time limits. |
| **Budgeting & Metrics** | `inferRequestPurpose()` | `src/services/agent/contextOptimizer.ts` | Labels the upcoming turn (`product_extraction`, `comparison_and_cost`, `scoring_evaluation`, `recommendation_validation`, `final_recommendation`, or `schema_retry`). |
| **Output Cap** | `selectMaxOutputTokens()` | `src/services/agent/contextOptimizer.ts` | Caps output tokens per turn (`768` extraction, `1024` compare/score/validate, `1536` final/retry). |
| **Pre-call Estimate** | `estimateRequestInputTokens()` | `src/services/agent/contextOptimizer.ts` | Estimates input tokens (`chars/4`) across system instruction, tools, full history, and schema before calling Gemini. |
| **Model Call** | `runGeminiRestTurn()` | `src/background/geminiRest.ts` | Sends the streaming SSE request directly to Gemini Interactions API from the MV3 background worker (no local server). |
| **Request Builder** | `buildInteractionsRequestBody()` | `src/background/geminiRest.ts` | Formats `model`, `input`, `store: false`, `system_instruction`, `tools`, `response_format`, and `generation_config.max_output_tokens`. |
| **Rate-Limit Guard** | `computeBackoffDelayMs()` | `src/background/geminiRest.ts` | Computes bounded exponential backoff with jitter (honoring `Retry-After`) for HTTP `429`/`500`/`502`/`503`. Never retries `400`/`401`/`403`/`404`. |
| **Usage Parsing** | `extractGeminiUsageMetadata()` | `src/background/geminiRest.ts` | Extracts actual token counts from Gemini responses (`usage` / `usage_metadata` / `usageMetadata`) when provided. |
| **Usage Tracking** | `buildTokenUsageRecord()` & `summarizeTokenUsage()` | `src/services/agent/contextOptimizer.ts` | Records each turn's metrics and aggregates totals without ever conflating estimates with actual API counts. |
| **Tool Execution** | `executeAgentToolCall()` | `src/services/agent/toolExecutor.ts` | Validates tool names and argument shapes, then dispatches to the real deterministic tool implementation. |
| **Scope Security** | `assertTabInScope()` | `src/services/agent/toolExecutor.ts` | Blocks any `tabId` that was not explicitly selected by the user (`SCOPE_VIOLATION`). |
| **UI Summary** | `buildToolActionSummary()` | `src/services/agent/actionSummary.ts` | Generates readable step descriptions for the live Activity timeline. |
| **History Compaction** | `compactToolPayloadForModel()` | `src/services/agent/contextOptimizer.ts` | Trims redundant/UI-only fields before appending `function_result` to model history while keeping the **full uncompacted payload** in the UI. |
| **Final Text** | `extractCombinedModelText()` | `src/services/agent/agentLoop.ts` | Collects text blocks from `model_output` steps when Gemini stops requesting tools. |
| **Verdict Guard** | `validateStructuredRecommendation()` | `src/services/agent/recommendationSchema.ts` | Verifies the final JSON schema, grounds `recommendedTabId`/price/URL against tool outputs, and downgrades dishonest `within_budget` claims. |

### Typical 5-Turn Execution Walkthrough

| Turn | Purpose | Model Action / Tool Calls | Why It Matters |
| --- | --- | --- | --- |
| **Turn 1** | `product_extraction` | Requests `extract_product_details` or `deep_extract_product_details` for each selected tab (in parallel) | Grounds all facts in real DOM/JSON-LD data instead of guessing. |
| **Turn 2** | `comparison_and_cost` | Calls `inspect_product_specs` (for missing specs), `calculate_total_cost`, and `compare_products` | Checks hidden/missing specs once, computes exact INR totals, detects category mismatches & variant differences. |
| **Turn 3** | `scoring_evaluation` | Calls `score_product_fit` for each extracted product | Computes transparent 0–100 scores using user weights & missing-data coverage (never treats unknowns as zero). |
| **Turn 4** | `recommendation_validation` | Calls `validate_recommendation` on the leading candidate | Audits claimed price, delivery fee, budget status, and specs against authoritative tool results. |
| **Turn 5** | `final_recommendation` | Emits structured JSON recommendation (with `RECOMMENDATION_RESPONSE_FORMAT`) | Validated by `validateStructuredRecommendation()`; displayed as the final verified card. |

### Key Safety & Reliability Guarantees

1. **Full-history stateless replay:** Sends the entire accumulated `history` (`user_input`, `thought` signatures, `model_output`, `function_call`, `function_result`) on every turn with `store: false`, pairing every `function_result` with its matching `call_id` and `name`.
2. **No hidden reasoning leakage:** Thought signatures stay in memory for accurate replay; hidden model reasoning text is never emitted to the UI timeline.
3. **No-repeat guards:** Prevents looping on unavailable specs (`alreadyChecked: true`) and replaces repeated extractions for the same tab with a compact stub.
4. **Limits, timeouts & instant cancellation:** `DEFAULT_MAX_TURNS = 8`, `35s` per-turn timeout, `120s` total timeout, and clicking **Stop** aborts the active `fetch()` inside the background service worker immediately.
5. **Budget-honesty guard & single retry:** Downgrades `within_budget` to `unknown` when price/delivery is incomplete; nudges once if Turn 1 skipped tool extraction; retries once with exact schema errors if final JSON fails validation.

---

## Troubleshooting

- **API key rejected (`API_KEY_INVALID`):** Open **Settings**, click **Test key**, and confirm you pasted a valid key from Google AI Studio without extra spaces.
- **Quota or rate limit (`RATE_LIMITED` / 429):** Wait a minute and retry, switch the model to `gemini-3.5-flash-lite` in **Settings**, or check your Google AI Studio quota/billing tier.
- **Network error reaching `generativelanguage.googleapis.com`:** Check your internet connection, VPN, or corporate firewall rules.
- **Extension not detecting tabs:** Open a specific product detail page (`amazon.in/dp/...` or `flipkart.com/.../p/itm...`), then click the refresh button in **Products**.
- **Stale extension after rebuilding:** Click the reload icon on the BuyWise Agent card in `chrome://extensions`.
