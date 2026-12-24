export class HttpError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class EmailDeliveryError extends Error {
  constructor() {
    super('Email delivery failed.');
    this.name = 'EmailDeliveryError';
  }
}
