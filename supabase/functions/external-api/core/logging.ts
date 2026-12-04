import type { Audit } from "../app.ts";

// UUIDs are server-generated. Keep 1/16 of fast successes, all slow/error responses.
// This reduces only application INFO logs; gateway logs remain platform-managed.
export function requestLogger(write: (line: string) => void) {
  return (event: Audit) => {
    const complete = event.status !== 200 || event.duration_ms >= 1000;
    if (!complete && !event.request_id.startsWith("0")) return;
    write(JSON.stringify({ ...event, sample_rate: complete ? 1 : 1 / 16 }));
  };
}
