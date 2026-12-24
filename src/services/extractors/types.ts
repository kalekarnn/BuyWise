import type {RawProductSnapshot} from '@/src/types/product';
import type {
  AmazonExtractionDiagnostics,
  DiscoveredSection,
  ExtractionStageProgress,
  FlipkartExtractionDiagnostics,
  InteractionSummary,
  RawAttributeCandidate,
} from '@/src/types/extraction';

export interface DeepRawProductSnapshot extends RawProductSnapshot {
  brandText?: string | null;
  attributeCandidates: RawAttributeCandidate[];
  discoveredSections: DiscoveredSection[];
  interactionSummary: InteractionSummary;
  stageLog: ExtractionStageProgress[];
  genericFallbackUsed: boolean;
  flipkartDiagnostics?: FlipkartExtractionDiagnostics;
  amazonDiagnostics?: AmazonExtractionDiagnostics;
}
