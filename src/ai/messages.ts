/** What a language model is asked, and what it answers. The same for every company. */
export interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export type AgentPart = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };
export interface AgentToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}
export type AgentMessage =
  | { role: 'user'; content: AgentPart[] }
  | { role: 'assistant'; text: string; toolCalls: AgentToolCall[] }
  | { role: 'tool'; results: { id: string; content: AgentPart[]; isError?: boolean }[] };
/** What an `llm` provider receives. An endpoint gets the same thing without `signal` and `run`. */
export interface AgentRequest {
  system: string;
  messages: AgentMessage[];
  tools: AgentTool[];
  signal: AbortSignal;
  /** Runs a tool now, for services that manage their own tool loop. Others return `toolCalls` instead. */
  run: (name: string, input: Record<string, unknown>) => Promise<AgentPart[]>;
}
/** One turn of any model that can call tools. */
export type AgentModel = (request: AgentRequest) => Promise<{ text: string; toolCalls: AgentToolCall[] }>;
