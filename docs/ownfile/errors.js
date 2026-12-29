// Every error of the package has a `code` that does not change with the language, and a
// message ready to show. `status` is the provider's HTTP status, or 0 when there was no answer.
export class StorageError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.status = status;
  }
}

// The provider or the broker no longer accepts this browser's connection.
export class NotConnectedError extends StorageError {
  constructor(message) {
    super('not_connected', message, 401);
    this.name = 'NotConnectedError';
  }
}
