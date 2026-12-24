import type { ToolCall } from "./completions.js";

/** One turn's 0.9 Brain action breaker. Call IDs change between identical attempts. */
export class ActionBreaker {
  private readonly failures = new Map<string, number>();

  constructor(private readonly threshold: number | undefined) {}

  private key(call: ToolCall): string {
    return JSON.stringify([call.function.name, call.function.arguments]);
  }

  check(call: ToolCall): void {
    if (this.threshold && (this.failures.get(this.key(call)) ?? 0) >= this.threshold)
      throw new Error(
        `Blocked repeated action after ${this.threshold} failures. Change the arguments or try another approach.`,
      );
  }

  succeeded(call: ToolCall): void {
    if (this.threshold) this.failures.delete(this.key(call));
  }

  failed(call: ToolCall, message: string): string {
    if (!this.threshold) return message;
    const key = this.key(call);
    const count = this.failures.get(key) ?? 0;
    if (count >= this.threshold) return message;
    this.failures.set(key, count + 1);
    if (count + 1 < this.threshold) return message;
    return `${message} This exact action failed ${this.threshold} times and is blocked for this turn. Change the arguments or try another approach.`;
  }
}
