import { afterEach, beforeEach, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({
  fresh: false, blocked: false, fail: "", starts: [] as string[], holds: new Map<string, Promise<void>>(),
  async read(name: string) { this.starts.push(name); await this.holds.get(name); return this.fail === name ? { status: 503 } : null; },
}));
vi.mock("./config", () => ({ isLiveData: () => true }));
vi.mock("./client", () => ({ getSupabase: () => ({
  auth: {
    getSession: async () => ({ data: { session: {} } }),
    getUser: async () => ({ data: { user: { id: "user", user_metadata: {} } }, error: await fake.read("auth") }),
  },
  functions: { invoke: async () => {
    const error = await fake.read("freshDiscord"); fake.blocked = true;
    return { data: { present: false, hasRequiredRole: false }, error };
  } },
  from: () => { throw new Error("fragmented reads are forbidden"); },
  rpc: () => ({ abortSignal: async () => ({
    error: await fake.read("entry"),
    data: { authUserId: "user", requestStatus: null, discordCheck: { present: !fake.blocked, hasRequiredRole: !fake.blocked },
      member: { id: "member", publicCode: "Self", nick: "Self", access: fake.blocked ? "blocked" : "active",
        markTag: "AA", markBg: "#000", markFg: "#fff", tables: 1, avatarUrl: null, via: "discord",
        isRoot: false, permissions: fake.blocked ? [] : ["schedule"], hasRequiredRole: !fake.blocked,
        blockReason: fake.blocked ? "discord_left" : null } },
  }) }),
}) }));
import { loadLiveEntry } from "./auth";
beforeEach(() => {
  fake.fresh = false; fake.blocked = false; fake.fail = ""; fake.starts = []; fake.holds.clear();
  vi.stubGlobal("sessionStorage", { getItem: () => fake.fresh ? "1" : null, removeItem: () => { fake.fresh = false; } });
});
afterEach(() => vi.unstubAllGlobals());
function hold(name: string) { let release!: () => void; fake.holds.set(name, new Promise(resolve => { release = resolve; })); return release; }
async function settle() { for (let n = 0; n < 15; n++) await Promise.resolve(); }
it("does not admit a member before the complete snapshot arrives", async () => {
  const release = hold("entry"); let finished = false;
  const result = loadLiveEntry().then(value => { finished = true; return value; });
  await settle(); expect(fake.starts).toEqual(["auth", "entry"]); expect(finished).toBe(false);
  release(); await expect(result).resolves.toMatchObject({ kind: "member" });
});
it("fresh Discord validation finishes before the updated entry is read", async () => {
  fake.fresh = true; const release = hold("freshDiscord"); const result = loadLiveEntry();
  await settle(); expect(fake.starts).toEqual(["auth", "freshDiscord"]);
  release(); await expect(result).resolves.toMatchObject({ kind: "gate", reason: "discord_left", canRequest: false });
  expect(fake.starts).toEqual(["auth", "freshDiscord", "entry"]);
});
it("reported Discord outage falls back to the authoritative stored snapshot", async () => {
  fake.fresh = true; fake.fail = "freshDiscord";
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "gate", canRequest: false });
  expect(fake.starts).toEqual(["auth", "freshDiscord", "entry"]);
});
it.each(["entry", "freshDiscord"])("cancels a pending %s before accepting any result", async stage => {
  fake.fresh = stage === "freshDiscord";
  const controller = new AbortController(); const release = hold(stage);
  const result = loadLiveEntry(controller.signal); const rejected = expect(result).rejects.toBeDefined();
  await settle(); controller.abort(); release(); await rejected;
  expect(fake.starts).toEqual(stage === "entry" ? ["auth", "entry"] : ["auth", "freshDiscord"]);
});
