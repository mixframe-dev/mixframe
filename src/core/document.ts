/**
 * What every kind of document offers: a film, a picture, a deck, a song or a text.
 *
 * Commands, undo, saving, the assistant and live editing only use this, so they work the same for all of them.
 */
export type Unsubscribe = () => void;

export interface EditableDocument<Snapshot = unknown> {
  /** Increases with every change. */
  readonly version: number;
  /** The state at the last undo step. Two equal references mean that nothing changed. */
  readonly committed: Snapshot;
  /** The number of undo steps so far. */
  readonly steps: number;
  /** The state right now, to go back to with `rollback`. */
  mark(): Snapshot;
  /** Put back a marked state, as if what came after never happened. */
  rollback(to: Snapshot): void;
  addUndoStep(): void;
  /** Make one undo step of everything after step `from`. */
  squash(from: number): void;
  /**
   * - `change`: something changed
   * - `history`: an undo step was added, undone or redone
   * - `locked`: a change was refused, with what refused it
   */
  on(event: 'change' | 'history' | 'locked', listener: (detail?: unknown) => void): Unsubscribe;
}

/** A document that can be kept as text and opened again. */
export interface SavableDocument<Snapshot = unknown> extends EditableDocument<Snapshot> {
  saveToString(): Promise<string>;
  /** Open another document in place of this one, with a history of its own. */
  loadFromString(content: string): Promise<void>;
  /** Swap in other content as an edit, so that undo brings the current one back. */
  replaceWithString(content: string): Promise<void>;
}
