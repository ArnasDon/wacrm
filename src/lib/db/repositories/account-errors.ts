export class AccountRepoError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;
  readonly code: string;

  constructor(
    status: 400 | 401 | 403 | 404 | 409,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AccountRepoError';
    this.status = status;
    this.code = code;
  }
}

export class AccountValidationError extends AccountRepoError {
  constructor(message: string) {
    super(400, 'VALIDATION_ERROR', message);
    this.name = 'AccountValidationError';
  }
}

export class AccountUnauthorizedError extends AccountRepoError {
  constructor(message = 'Unauthorized') {
    super(401, 'UNAUTHORIZED', message);
    this.name = 'AccountUnauthorizedError';
  }
}

export class AccountForbiddenError extends AccountRepoError {
  constructor(message = 'Forbidden') {
    super(403, 'FORBIDDEN', message);
    this.name = 'AccountForbiddenError';
  }
}

export class AccountNotFoundError extends AccountRepoError {
  constructor(message = 'Not found') {
    super(404, 'NOT_FOUND', message);
    this.name = 'AccountNotFoundError';
  }
}

export class AccountConflictError extends AccountRepoError {
  constructor(message: string) {
    super(409, 'CONFLICT', message);
    this.name = 'AccountConflictError';
  }
}
