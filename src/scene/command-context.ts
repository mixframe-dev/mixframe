import { type Command, type CommandContext, Commands } from '../core/commands';
import { Edits } from './edits';
import type { SceneEngine } from './engine';

/** What a command on a scene gets. */
export interface SceneCommandContext extends CommandContext {
  engine: SceneEngine;
  edits: Edits;
}
export type SceneCommand<P = any> = Command<P, SceneCommandContext>;
export type SceneCommands = Commands<SceneCommandContext>;

export const createSceneCommands = (engine: SceneEngine, edits = new Edits(engine)): SceneCommands =>
  new Commands({ document: engine.store, engine, edits });
