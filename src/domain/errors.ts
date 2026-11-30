/** A refusal the person can do something about. The message is written to be shown as-is. */
export class RuleError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 422,
  ) {
    super(message);
    this.name = 'RuleError';
  }
}

export const notFound = (what: string) => new RuleError('NOT_FOUND', `${what} was not found.`, 404);
