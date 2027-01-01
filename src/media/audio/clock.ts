/** The player's time. It follows the speakers, so sound and picture stay together, but the speakers can stand still: before the first click, while a phone call holds them, or with no sound device at all. The film then runs on by the wall clock, without sound. */
export interface Speakers {
  /** Seconds. */
  readonly currentTime: number;
  readonly state: string;
}
/** How long the speakers may take to get going, in ms. */
const PATIENCE = 400;
export class SoundClock {
  /** Seconds the film is ahead of the speakers. */
  ahead = 0;
  private last = -1;
  private moved = 0;
  private read = 0;
  private stalled = false;
  /** `onReturn` runs once the speakers move again after the film went on without them. */
  constructor(
    private readonly speakers: Speakers,
    private readonly onReturn: () => void,
    private readonly wall: () => number = () => performance.now(),
  ) {}

  /** Playback was asked for: count the speakers' patience from here. */
  begin(): void {
    this.moved = this.read = this.wall();
    this.last = this.speakers.currentTime;
  }

  /** Seconds, never going back. */
  get time(): number {
    const now = this.wall();
    const at = this.speakers.currentTime;
    if (at !== this.last) {
      this.last = at;
      this.moved = now;
      if (this.stalled) {
        this.stalled = false;
        queueMicrotask(this.onReturn);
      }
    } else if (now - this.moved > PATIENCE) {
      this.stalled = true;
      this.ahead += Math.max(0, now - Math.max(this.read, this.moved + PATIENCE)) / 1000;
    }
    this.read = now;
    return at + this.ahead;
  }
}
