export interface AttemptRepository {
  reserve(subject: string): Promise<string | undefined>;
  release(subject: string, lease: string): Promise<boolean>;
  factorClock(subject: string): Promise<number | undefined>;
  fail(subject: string): Promise<void>;
  clear(subject: string): Promise<void>;
}
