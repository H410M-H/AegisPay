/**
 * One error taxonomy for the API (04_IMPLEMENTATION_PLAN.md section 5), rendered as
 * `{ error: { type, code, message, param, request_id } }` (02_SRS.md section 5.2).
 */
export type ErrorType =
  | 'invalid_request'
  | 'authentication_error'
  | 'permission_error'
  | 'not_found'
  | 'conflict'
  | 'idempotency_error'
  | 'rate_limit_error'
  | 'partner_error'
  | 'api_error';

const statusByType: Record<ErrorType, number> = {
  invalid_request: 400,
  authentication_error: 401,
  permission_error: 403,
  not_found: 404,
  conflict: 409,
  idempotency_error: 409,
  rate_limit_error: 429,
  partner_error: 502,
  api_error: 500,
};

export class AppError extends Error {
  readonly type: ErrorType;
  readonly code: string;
  readonly param: string | undefined;
  readonly status: number;

  constructor(
    type: ErrorType,
    code: string,
    message: string,
    opts: { param?: string; status?: number } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.type = type;
    this.code = code;
    this.param = opts.param;
    this.status = opts.status ?? statusByType[type];
  }
}

export const Errors = {
  invalid: (code: string, message: string, param?: string) =>
    new AppError('invalid_request', code, message, param ? { param } : {}),
  unauthenticated: (message = 'Invalid or missing API key.') =>
    new AppError('authentication_error', 'invalid_api_key', message),
  forbidden: (code = 'forbidden', message = 'You do not have permission to perform this action.') =>
    new AppError('permission_error', code, message),
  notFound: (what: string, param?: string) =>
    new AppError('not_found', 'resource_missing', `No such ${what}.`, param ? { param } : {}),
  conflict: (code: string, message: string) => new AppError('conflict', code, message),
  partner: (code: string, message: string) => new AppError('partner_error', code, message),
};

export interface ErrorBody {
  error: { type: ErrorType; code: string; message: string; param?: string; request_id: string };
}

export function errorBody(err: AppError, requestId: string): ErrorBody {
  return {
    error: {
      type: err.type,
      code: err.code,
      message: err.message,
      ...(err.param ? { param: err.param } : {}),
      request_id: requestId,
    },
  };
}
