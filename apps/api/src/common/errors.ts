export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
export const BadRequest = (m = 'Bad request', d?: unknown) => new AppError(400, 'BAD_REQUEST', m, d);
export const Unauthorized = (m = 'Unauthorized') => new AppError(401, 'UNAUTHORIZED', m);
export const Forbidden = (m = 'Forbidden') => new AppError(403, 'FORBIDDEN', m);
// 404 is used instead of 403 for out-of-scope objects so existence is never leaked.
export const NotFound = (m = 'Not found') => new AppError(404, 'NOT_FOUND', m);
export const Conflict = (m = 'Conflict', d?: unknown) => new AppError(409, 'CONFLICT', m, d);
export const Unprocessable = (code: string, m: string, d?: unknown) => new AppError(422, code, m, d);
export const TooMany = (m = 'Too many requests') => new AppError(429, 'RATE_LIMITED', m);
