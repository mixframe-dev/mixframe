/** Positions for faders and meters. Both give most of their travel to the levels people work at. */
export const FLOOR = -60;
export const TOP = 12;
export const toDb = (v: number): number => (v > 0.000001 ? 20 * Math.log10(v) : -Infinity);
/** Fader height, 0 to 1, for a level in dB. 0 dB sits at about three quarters. */
export const faderAt = (db: number): number =>
  db <= FLOOR ? 0 : Math.min(1, ((db - FLOOR) / (TOP - FLOOR)) ** 1.6);
export const dbAt = (at: number): number =>
  at <= 0.002 ? -Infinity : FLOOR + Math.min(1, at) ** (1 / 1.6) * (TOP - FLOOR);
/** Meter height, 0 to 1: -60 dB to +6 dB. */
export const meterAt = (db: number): number =>
  Math.max(0, Math.min(1, ((Math.max(-60, db) + 60) / 66) ** 1.6));
/** A level as the two settings it is stored in: volume up to 0 dB, gain above it. */
export const split = (db: number): { volume: number; gain: number } =>
  db > 0
    ? { volume: 1, gain: Math.min(TOP, db) }
    : { volume: Number.isFinite(db) ? 10 ** (db / 20) : 0, gain: 0 };
export const showDb = (db: number): string =>
  db < FLOOR
    ? '−∞'
    : db
        .toFixed(1)
        .replace('-', '−')
        .replace(/^−0\.0$/, '0.0');
