/// Thrown anywhere below the route handler; the error handler in app.ts turns it
/// into the same `{ error, message }` shape every other failure uses.
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly error: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, "Not Found", `${what} not found`);
export const forbidden = (message: string) => new AppError(403, "Forbidden", message);
export const badRequest = (message: string) => new AppError(400, "Bad Request", message);
export const conflict = (message: string) => new AppError(409, "Conflict", message);
export const unprocessable = (message: string) => new AppError(422, "Unprocessable Entity", message);
