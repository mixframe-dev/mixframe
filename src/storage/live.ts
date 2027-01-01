/** Editing a project together with others. How changes travel is up to the kind of document. */
export interface Person {
  id: string;
  name: string;
  color?: string;
  avatarUri?: string;
}
export interface Present extends Person {
  time?: number;
  selection?: number[];
}
/** Joins the project with this id. `start` begins to send and receive; it isn't called if the project was closed meanwhile. */
export type LiveSession = (
  projectId: string,
  onPeople: (people: Present[]) => void,
) => Promise<{ start(): void; close(): void }>;
