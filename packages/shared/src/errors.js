'use strict';

const ErrorCodes = Object.freeze({
  VALIDATION: 'VALIDATION',
  NOT_FOUND: 'NOT_FOUND',
  FORBIDDEN: 'FORBIDDEN',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  CAPACITY_EXCEEDED: 'CAPACITY_EXCEEDED',
  INTERNAL: 'INTERNAL',
});

class AppError extends Error {
  /**
   * @param {string} code one of ErrorCodes
   * @param {string} message safe, user-displayable message (never include secrets)
   * @param {object} [details] extra safe context for logs
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
}

module.exports = { AppError, ErrorCodes };
