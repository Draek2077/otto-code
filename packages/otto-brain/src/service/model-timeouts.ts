/** Model control waits for the supervisor, including teardown during a reload. */
export const MODEL_READY_TIMEOUT_MS = 5 * 60_000;
export const MODEL_LOAD_TIMEOUT_MS = MODEL_READY_TIMEOUT_MS + 15_000;
