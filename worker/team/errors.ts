export class TeamError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}
export function invalid(message: string): never { throw new TeamError(422, 'invalid_input', message) }
