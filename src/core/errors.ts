/** Raised by API members that exist in the interface but have no implementation yet. */
export class NotSupportedError extends Error {
  constructor(what: string) {
    super(`${what} is not supported`);
    this.name = 'NotSupportedError';
  }
}

/** Raised for invalid handles, properties and values. */
export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}
