export type ErrorCode =
  | "ALLERGEN_BLOCKED"
  | "DIET_BLOCKED"
  | "RESTAURANT_CLOSED"
  | "DIFFERENT_RESTAURANT"
  | "OVER_LIMIT"
  | "ETA_EXCEEDED"
  | "EMPTY_CART"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CART_CHANGED"
  | "HIGH_VALUE_UNCONFIRMED"
  | "NOT_FOUND"
  | "NOT_CANCELLABLE";

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
  suggestion: string;
}

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  ALLERGEN_BLOCKED: 400,
  DIET_BLOCKED: 400,
  RESTAURANT_CLOSED: 400,
  DIFFERENT_RESTAURANT: 409,
  OVER_LIMIT: 400,
  ETA_EXCEEDED: 400,
  EMPTY_CART: 400,
  CONFIRMATION_INVALID: 400,
  CONFIRMATION_EXPIRED: 400,
  CART_CHANGED: 409,
  HIGH_VALUE_UNCONFIRMED: 400,
  NOT_FOUND: 404,
  NOT_CANCELLABLE: 409,
};

export class ServiceError extends Error {
  readonly code: ErrorCode;
  readonly suggestion: string;
  readonly statusCode: number;

  constructor(code: ErrorCode, message: string, suggestion: string) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.suggestion = suggestion;
    this.statusCode = STATUS_BY_CODE[code];
  }

  toJSON(): ErrorPayload {
    return {
      code: this.code,
      message: this.message,
      suggestion: this.suggestion,
    };
  }
}

export function makeError(
  code: ErrorCode,
  message: string,
  suggestion: string
): ServiceError {
  return new ServiceError(code, message, suggestion);
}
