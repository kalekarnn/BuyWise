import {deepExtractProductFromTab} from '@/src/services/extractors';
import type {
  AmazonExtractionDiagnostics,
  AttributeConflictSummary,
  DiscoveredSection,
  ExtractionConfidence,
  ExtractionStageProgress,
  FlipkartExtractionDiagnostics,
  InteractionSummary,
  ProductExtractionReport,
  StructuredAttribute,
} from '@/src/types/extraction';
import type {Product} from '@/src/types/product';
import {fail, ok, type AgentToolDefinition} from './types';

export interface DeepExtractProductDetailsInput {
  tabId: number;
  requiredAttributes?: string[];
  maxInteractions?: number;
  skipInteraction?: boolean;
}

export interface DeepExtractProductDetailsOutput {
  product: Product;
  report: ProductExtractionReport;
  attributes: StructuredAttribute[];
  discoveredSections: DiscoveredSection[];
  interactionSummary: InteractionSummary;
  stageLog: ExtractionStageProgress[];
  missingFields: string[];
  conflicts: AttributeConflictSummary[];
  confidence: ExtractionConfidence;
  genericFallbackUsed: boolean;
  errors: string[];
  flipkartDiagnostics?: FlipkartExtractionDiagnostics;
  amazonDiagnostics?: AmazonExtractionDiagnostics;
}

export const deepExtractProductDetailsTool: AgentToolDefinition<
  DeepExtractProductDetailsInput,
  DeepExtractProductDetailsOutput
> = {
  name: 'deep_extract_product_details',
  description:
    'Runs BuyWise multi-stage Smart Product Extraction on a selected tab: (1) JSON-LD/Open Graph/meta/visible DOM extraction, (2) dynamic section discovery, (3) safe expansion of specs/tabs/accordions + lazy-load scroll + MutationObserver (never clicks buy/cart/login/checkout controls), and (4) deep attribute extraction with source sections, normalization, conflict detection, and verification statuses.',
  inputSchema: {
    type: 'object',
    properties: {
      tabId: {
        type: 'number',
        description: 'Chrome tab ID of a selected supported product detail page.',
      },
      requiredAttributes: {
        type: 'array',
        items: {type: 'string'},
        description:
          'Optional list of category-relevant attribute names to verify and flag if missing (e.g. ["RAM", "Battery", "Fabric", "Sole"]).',
      },
      maxInteractions: {
        type: 'number',
        description: 'Optional cap on safe accordion/tab interactions (default 8, max 20).',
      },
      skipInteraction: {
        type: 'boolean',
        description: 'Optional flag to extract only visible and structured data without clicking expanders.',
      },
    },
    required: ['tabId'],
  },
  outputSchema: {
    type: 'object',
    properties: {
      product: {type: 'object'},
      attributes: {type: 'array'},
      discoveredSections: {type: 'array'},
      interactionSummary: {type: 'object'},
      stageLog: {type: 'array'},
      missingFields: {type: 'array'},
      conflicts: {type: 'array'},
      confidence: {type: 'string'},
      genericFallbackUsed: {type: 'boolean'},
      errors: {type: 'array'},
      flipkartDiagnostics: {type: 'object'},
      amazonDiagnostics: {type: 'object'},
    },
    required: [
      'product',
      'attributes',
      'discoveredSections',
      'interactionSummary',
      'missingFields',
      'conflicts',
      'confidence',
      'errors',
    ],
  },
  async execute(input: DeepExtractProductDetailsInput) {
    if (!Number.isInteger(input?.tabId) || input.tabId <= 0) {
      return fail(
        'INVALID_INPUT',
        'A valid positive integer tabId is required for deep_extract_product_details.'
      );
    }
    const maxInteractions =
      typeof input.maxInteractions === 'number' && Number.isFinite(input.maxInteractions)
        ? Math.max(0, Math.min(20, Math.floor(input.maxInteractions)))
        : 8;

    const outcome = await deepExtractProductFromTab(input.tabId, {
      requiredAttributes: Array.isArray(input.requiredAttributes) ? input.requiredAttributes : [],
      maxInteractions,
      skipInteraction: Boolean(input.skipInteraction),
    });

    if (!outcome.ok) {
      return fail(outcome.failure.code, outcome.failure.message);
    }

    const {product, report} = outcome;
    return ok({
      product,
      report,
      attributes: report.attributes,
      discoveredSections: report.discoveredSections,
      interactionSummary: report.interactionSummary,
      stageLog: report.stageLog,
      missingFields: report.missingFields,
      conflicts: report.conflicts,
      confidence: report.confidence,
      genericFallbackUsed: report.genericFallbackUsed,
      errors: report.errors,
      ...(report.flipkartDiagnostics ? {flipkartDiagnostics: report.flipkartDiagnostics} : {}),
      ...(report.amazonDiagnostics ? {amazonDiagnostics: report.amazonDiagnostics} : {}),
    });
  },
};
