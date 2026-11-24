export interface JobLogger {
  info(obj: object, message?: string): void;
  error(obj: object, message?: string): void;
}
