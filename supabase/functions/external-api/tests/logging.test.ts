import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { requestLogger } from "../core/logging.ts";

Deno.test("logs: retain errors and slow successes, sample fast successes across UUID buckets", () => {
  const lines: string[] = [];
  const log = requestLogger((line) => lines.push(line));
  for (const digit of "0123456789abcdef") {
    log({
      request_id: `${digit}0000000-0000-4000-8000-000000000000`,
      status: 200,
      duration_ms: 20,
    });
  }
  strictEqual(lines.length, 1);
  strictEqual(JSON.parse(lines[0]).sample_rate, 1 / 16);
  for (const status of [400, 401, 403, 404, 405, 422, 429, 500, 503]) {
    log({ request_id: "ffffffff-0000-4000-8000-000000000000", status, duration_ms: 1 });
  }
  log({ request_id: "ffffffff-0000-4000-8000-000000000000", status: 200, duration_ms: 1000 });
  strictEqual(lines.length, 11);
  deepStrictEqual(lines.slice(1).map((line) => JSON.parse(line).sample_rate), Array(10).fill(1));
});
