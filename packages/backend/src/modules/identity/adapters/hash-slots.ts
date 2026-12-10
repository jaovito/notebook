export class HashSlots {
  private active = 0;
  private readonly waiting = new Set<() => void>();

  constructor(
    private readonly capacity = 2,
    private readonly maxWaiting = 8,
    private readonly timeoutMs = 2000,
  ) {}

  async enter(): Promise<boolean> {
    if (this.active < this.capacity) {
      this.active++;
      return true;
    }
    if (this.waiting.size >= this.maxWaiting) {
      return false;
    }
    return new Promise((resolve) => {
      const admit = () => {
        clearTimeout(timer);
        resolve(true);
      };

      const timer = setTimeout(() => {
        this.waiting.delete(admit);
        resolve(false);
      }, this.timeoutMs);
      this.waiting.add(admit);
    });
  }

  leave() {
    const next = this.waiting.values().next().value;
    if (next) {
      this.waiting.delete(next);
      next();
    } else {
      this.active--;
    }
  }
}
