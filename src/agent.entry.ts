export { Agent } from './ai/agent/agent';
export { ToolHost } from './scene/agent/tools';
export type { CustomTool, ToolContext } from './scene/agent/tools';
export type {
  AgentConfiguration,
  AgentMessage,
  AgentModel,
  AgentPart,
  AgentRequest,
  AgentTool,
  AgentToolCall,
  LogEntry,
} from './ai/agent/agent';
export { Commands, CommandError } from './core/commands';
export type { CommandInfo, ParamSchema } from './core/commands';
export type { SceneCommand as Command } from './scene/command-context';
export type { SceneCommandContext as CommandContext } from './scene/command-context';
export { builtinCommands } from './scene/commands';
export { createSceneCommands } from './scene/command-context';
