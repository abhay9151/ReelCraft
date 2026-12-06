export class TimelineOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimelineOperationError";
  }
}

export class TimelineValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimelineValidationError";
  }
}
