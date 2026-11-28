/** What the AI layer needs from the host to talk to a model. Implemented in src/host. */

export interface ConnectionProfile {
  id: string;
  name: string;
  api?: string;
  model?: string;
}

export interface JsonSchemaSpec {
  name: string;
  description?: string;
  strict?: boolean;
  value: Record<string, unknown>;
}

export interface CompletionRequest {
  /** Connection profile to use; undefined means the chat's current connection. */
  profileId?: string;
  system?: string;
  prompt: string;
  maxTokens: number;
  /** Ask the backend for structured output. Backends that cannot do it may ignore it. */
  jsonSchema?: JsonSchemaSpec;
  signal?: AbortSignal;
}

export interface ModelPort {
  listProfiles(): ConnectionProfile[];
  complete(request: CompletionRequest): Promise<string>;
}
