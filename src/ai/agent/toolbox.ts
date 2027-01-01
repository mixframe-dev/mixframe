/** What an assistant can use. Each kind of document brings its own; the MCP server offers the same. */
import type { AgentPart, AgentTool } from '../messages';

export interface ToolContext {
  signal: AbortSignal;
  /** A line about what is happening, for a person. */
  note?: (text: string, failed?: boolean) => void;
}
/** An ability added by the host or a plugin. `C` is what the document hands to it. */
export interface HostTool<C = any> extends AgentTool {
  run: (input: any, context: C) => unknown;
}
export interface AgentToolbox {
  /** How to work with this kind of document, for the system prompt. */
  readonly guide: string;
  readonly tools: AgentTool[];
  readonly custom: Map<string, HostTool>;
  call(name: string, input: Record<string, any>, context: ToolContext): Promise<AgentPart[]>;
}
