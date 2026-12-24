export type ToolErrorCode =
  | 'INVALID_INPUT'
  | 'RUNTIME_UNAVAILABLE'
  | 'TAB_NOT_FOUND'
  | 'UNSUPPORTED_PAGE'
  | 'ACCESS_RESTRICTED'
  | 'EXTRACTION_FAILED'
  | 'INSUFFICIENT_PRODUCTS';

export interface ToolError {
  code: ToolErrorCode;
  message: string;
}

export type ToolResult<T> =
  | {ok: true; data: T}
  | {ok: false; error: ToolError};

export interface ToolSchemaDescriptor {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
  description?: string;
}

export interface AgentToolDefinition<TInput, TOutput> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ToolSchemaDescriptor;
  readonly outputSchema: ToolSchemaDescriptor;
  execute(input: TInput): Promise<ToolResult<TOutput>>;
}

export function ok<T>(data: T): ToolResult<T> {
  return {ok: true, data};
}

export function fail<T>(code: ToolErrorCode, message: string): ToolResult<T> {
  return {ok: false, error: {code, message}};
}
