import { beforeEach, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({
  session: true, userId: "auth-self", storedError: null as unknown, authError: null as unknown,
  failure: null as unknown, missing: false, blocked: false, role: true, discord: true,
  selfCreateLinks: false, selfCreateError: null as unknown, malformed: false, wrongAccount: false,
  calls: [] as string[],
}));
vi.mock("./config", () => ({ isLiveData: () => true }));
vi.mock("./client", () => ({ getSupabase: () => ({
  auth: {
    getSession: async () => ({ data: { session: fake.session ? {} : null }, error: fake.storedError }),
    getUser: async () => { fake.calls.push("getUser"); return { data: { user: { id: fake.userId, user_metadata: {} } }, error: fake.authError }; },
  },
  from: () => { throw new Error("entry must not perform fragmented table reads"); },
  rpc: (name: string) => {
    fake.calls.push(name);
    if (name === "self_create_profile" && fake.selfCreateLinks) fake.missing = false;
    return { abortSignal: async () => ({
      error: name === "self_create_profile" ? fake.selfCreateError : fake.failure,
      data: fake.malformed ? {} : {
        authUserId: fake.wrongAccount ? "other" : fake.userId, requestStatus: null,
        discordCheck: fake.discord ? { present: true, hasRequiredRole: fake.role } : null,
        member: fake.missing ? null : {
          id: "self", publicCode: "Self", access: fake.blocked || !fake.role ? "blocked" : "active",
          nick: "Self", via: "discord", isRoot: false, permissions: fake.blocked || !fake.role ? [] : ["schedule"],
          hasRequiredRole: fake.role, blockReason: fake.blocked ? "manual" : !fake.role ? "missing_redparty" : null,
          markTag: "AA", markBg: "#000", markFg: "#fff", tables: 3, avatarUrl: null,
        },
      },
    }) };
  },
}) }));
import { loadLiveEntry, loadLiveMember } from "./auth";
beforeEach(() => {
  Object.assign(fake, { session: true, userId: "auth-self", storedError: null, authError: null, failure: null,
    missing: false, blocked: false, role: true, discord: true, selfCreateLinks: false,
    selfCreateError: null, malformed: false, wrongAccount: false, calls: [] });
});
it("restores an active member with one verified Auth call and one complete RPC", async () => {
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "member", session: { memberId: "self", tables: 3, permissions: ["schedule"] } });
  expect(fake.calls).toEqual(["getUser", "load_member_entry"]);
});
it("does not contact Auth or the database without a stored session", async () => {
  fake.session = false;
  await expect(loadLiveEntry()).resolves.toEqual({ kind: "none" });
  expect(fake.calls).toEqual([]);
});
it("fails closed on RPC failure, malformed data and responses for a different account", async () => {
  fake.failure = { status: 503 };
  await expect(loadLiveEntry()).rejects.toEqual(fake.failure);
  fake.failure = null; fake.malformed = true;
  await expect(loadLiveEntry()).rejects.toThrow("invalid-entry-snapshot");
  fake.malformed = false; fake.wrongAccount = true;
  await expect(loadLiveEntry()).rejects.toThrow("invalid-entry-snapshot");
  expect(fake.calls).not.toContain("self_create_profile");
});
it("does not turn an Auth outage into a signed-out visitor", async () => {
  fake.authError = { name: "AuthRetryableFetchError", status: 504 };
  await expect(loadLiveEntry()).rejects.toEqual(fake.authError);
  await expect(loadLiveMember()).rejects.toEqual(fake.authError);
  fake.storedError = fake.authError;
  await expect(loadLiveEntry()).rejects.toEqual(fake.authError);
});
it("returns none only for a confirmed Auth rejection", async () => {
  fake.authError = { code: "session_not_found", status: 401 };
  await expect(loadLiveEntry()).resolves.toEqual({ kind: "none" });
  expect(fake.calls).not.toContain("load_member_entry");
});
it("preserves manual blocking and missing-role gates without profile creation", async () => {
  fake.blocked = true;
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "gate", canRequest: false, reason: "manual" });
  fake.blocked = false; fake.role = false;
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "gate", canRequest: false, reason: "missing_redparty" });
  expect(fake.calls).not.toContain("self_create_profile");
});
it("cancels abandoned reads before contacting the database", async () => {
  const abort = new AbortController(); abort.abort();
  await expect(loadLiveEntry(abort.signal)).rejects.toBeDefined();
  expect(fake.calls).toEqual([]);
});
it("disabled self-registration opens the request gate, but an outage does not", async () => {
  fake.missing = true; fake.selfCreateError = { code: "42501", message: "self-create-disabled" };
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "gate", requestKind: "join", canRequest: true });
  expect(fake.calls).toEqual(["getUser", "load_member_entry", "self_create_profile", "load_member_entry"]);
  fake.selfCreateError = { code: "57014", message: "query cancelled" };
  await expect(loadLiveEntry()).rejects.toEqual(fake.selfCreateError);
});
it("re-reads the authoritative snapshot after linking an existing card", async () => {
  fake.missing = true; fake.selfCreateLinks = true;
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "member", session: { memberId: "self" } });
  expect(fake.calls).toEqual(["getUser", "load_member_entry", "self_create_profile", "load_member_entry"]);
});
it("never self-creates without a verified Discord snapshot and role", async () => {
  fake.missing = true; fake.discord = false;
  await expect(loadLiveEntry()).resolves.toMatchObject({ kind: "gate", canRequest: false });
  expect(fake.calls).not.toContain("self_create_profile");
});
