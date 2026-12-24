export {buildToolActionSummary} from './actionSummary';
export {
  DEFAULT_MAX_TURNS,
  DEFAULT_TOTAL_TIMEOUT_MS,
  DEFAULT_TURN_TIMEOUT_MS,
  runBuyWiseAgentLoop,
  type RunAgentLoopInput,
  type RunAgentLoopOutput,
} from './agentLoop';
export {
  buildTokenUsageRecord,
  compactProductForModel,
  compactToolPayloadForModel,
  estimateRequestInputTokens,
  estimateTokens,
  inferRequestPurpose,
  selectMaxOutputTokens,
  summarizeTokenUsage,
} from './contextOptimizer';
export {buildInitialUserPrompt, BUYWISE_SYSTEM_INSTRUCTION} from './prompts';
export {
  createBackgroundGeminiClient,
  getExtensionSettings,
  removeExtensionApiKey,
  saveExtensionApiKey,
  saveExtensionModel,
  testExtensionApiKey,
} from './backgroundClient';
export {
  checkAgentProxyHealth,
  createProxyModelClient,
  getSavedAgentProxyUrl,
  resolveAgentProxyBaseUrl,
  saveAgentProxyUrl,
  type ProxyHealthResponse,
} from './proxyClient';
export {
  RECOMMENDATION_RESPONSE_FORMAT,
  validateStructuredRecommendation,
  type RecommendationValidationResult,
} from './recommendationSchema';
export {ALLOWED_TOOL_NAMES, BUYWISE_GEMINI_TOOLS} from './toolDeclarations';
export {
  executeAgentToolCall,
  type ExecutedToolResult,
  type ToolExecutionContext,
} from './toolExecutor';
