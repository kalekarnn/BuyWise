import type {ProductCategory, SupportedSiteId} from './product';

export type ExtractionVerificationStatus =
  | 'verified_visible'
  | 'extracted_structured'
  | 'extracted_after_expansion'
  | 'inferred_normalization'
  | 'conflicting_information'
  | 'not_found';

export const VERIFICATION_STATUS_LABELS: Record<ExtractionVerificationStatus, string> = {
  verified_visible: 'Verified from visible page',
  extracted_structured: 'Extracted from structured data',
  extracted_after_expansion: 'Extracted after expansion',
  inferred_normalization: 'Inferred normalization',
  conflicting_information: 'Conflicting information',
  not_found: 'Not found',
};

export type ExtractionMethod =
  | 'dom_table'
  | 'dom_bullets'
  | 'dom_key_value'
  | 'dom_definition_list'
  | 'dom_text'
  | 'json_ld'
  | 'open_graph'
  | 'meta_tag'
  | 'adapter_selector'
  | 'expanded_section'
  | 'generic_fallback';

export type ExtractionConfidence = 'high' | 'medium' | 'low';

export interface AttributeConflictValue {
  value: string;
  sourceSection: string;
  extractionMethod: ExtractionMethod;
}

export interface StructuredAttribute {
  name: string;
  originalLabel?: string;
  normalizedValue: string | null;
  originalValue: string | null;
  sourceSection: string;
  sourceUrl: string;
  extractionMethod: ExtractionMethod;
  confidence: ExtractionConfidence;
  verificationStatus: ExtractionVerificationStatus;
  extractedAt: string;
  visibilityState?: 'visible' | 'hidden_or_clipped' | 'expanded_active';
  hiddenContent?: boolean;
  conflictingValues?: AttributeConflictValue[];
}

export type ExtractionStageId =
  | 'initial_extraction'
  | 'section_discovery'
  | 'section_expansion'
  | 'loading_dynamic'
  | 'spec_extraction'
  | 'normalizing_attributes'
  | 'completed'
  | 'partial'
  | 'failed';

export const EXTRACTION_STAGE_LABELS: Record<ExtractionStageId, string> = {
  initial_extraction: 'Initial extraction',
  section_discovery: 'Discovering expandable sections',
  section_expansion: 'Expanding product details',
  loading_dynamic: 'Loading additional information',
  spec_extraction: 'Extracting specifications',
  normalizing_attributes: 'Normalizing attributes',
  completed: 'Extraction completed',
  partial: 'Extraction partially completed',
  failed: 'Extraction failed',
};

export interface ExtractionStageProgress {
  stage: ExtractionStageId;
  label: string;
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed';
  detail?: string;
  timestamp: string;
}

export interface DiscoveredSection {
  id: string;
  label: string;
  kind: 'accordion' | 'tab' | 'button' | 'details' | 'hidden_container';
  selectorHint: string;
  expanded: boolean;
  skippedReason?: string;
}

export interface InteractionSummary {
  maxInteractions: number;
  interactionsPerformed: number;
  sectionsExpanded: number;
  tabsActivated: number;
  scrollSteps: number;
  dynamicNodesObserved: number;
  durationMs: number;
  timedOut: boolean;
  cancelled: boolean;
  skippedUnsafeControls: number;
}

export interface FlipkartExtractionDiagnostics {
  allDetailsFound: boolean;
  allDetailsExpanded: boolean;
  specificationsTabFound: boolean;
  descriptionTabFound: boolean;
  warrantyTabFound: boolean;
  manufacturerInfoTabFound: boolean;
  showMoreFound: number;
  showMoreProcessed: number;
  seeMoreFound: number;
  seeMoreProcessed: number;
  specificationGroupsDiscovered: number;
  keyValuePairsExtracted: number;
  hiddenAttributesDiscovered: number;
  duplicateAttributesRemoved: number;
  conflictingAttributesDetected: number;
  descriptionExtracted: boolean;
  warrantyExtracted: boolean;
  manufacturerInfoExtracted: boolean;
  passivePathPairs: number;
  activePathPairs: number;
}

export interface AmazonExtractionDiagnostics {
  amazonPageDetected: boolean;
  prodDetailsFound: boolean;
  sectionsDiscovered: string[];
  specificationTablesFound: number;
  rowsExtracted: number;
  collapsedSectionsInspected: number;
  dynamicallyExpandedSections: number;
  missingAttributesCount: number;
  conflictingAttributesCount: number;
  duplicateAttributesRemoved: number;
  excludedFeedbackOrNoiseRows: number;
  errors: string[];
}

export interface SmartExtractionOptions {
  maxInteractions?: number;
  maxScrollSteps?: number;
  maxDurationMs?: number;
  settleWaitMs?: number;
  requiredAttributes?: string[];
  skipInteraction?: boolean;
  categoryHint?: ProductCategory | 'auto';
}

export interface RawAttributeCandidate {
  rawName: string;
  rawValue: string;
  sourceSection: string;
  method: ExtractionMethod;
  afterExpansion: boolean;
  hiddenContent?: boolean;
  visibilityState?: 'visible' | 'hidden_or_clipped' | 'expanded_active';
}

export interface AttributeConflictSummary {
  attributeName: string;
  values: AttributeConflictValue[];
}

export interface ProductExtractionReport {
  tabId: number;
  url: string;
  site: SupportedSiteId;
  siteName: string;
  status: 'completed' | 'partial' | 'failed';
  attributes: StructuredAttribute[];
  discoveredSections: DiscoveredSection[];
  interactionSummary: InteractionSummary;
  stageLog: ExtractionStageProgress[];
  missingFields: string[];
  conflicts: AttributeConflictSummary[];
  confidence: ExtractionConfidence;
  genericFallbackUsed: boolean;
  errors: string[];
  extractedAt: string;
  flipkartDiagnostics?: FlipkartExtractionDiagnostics;
  amazonDiagnostics?: AmazonExtractionDiagnostics;
}
