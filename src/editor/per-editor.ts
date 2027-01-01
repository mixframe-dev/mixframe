import type { Mixframe } from './sdk';

/** Something that several features of one editor share: made once for each editor, when it is first asked for. */
export function perEditor<T>(make: (sdk: Mixframe) => T): (sdk: Mixframe) => T {
  const made = new WeakMap<Mixframe, T>();
  return (sdk) => {
    let value = made.get(sdk);
    if (value === undefined) {
      value = make(sdk);
      made.set(sdk, value);
    }
    return value;
  };
}
