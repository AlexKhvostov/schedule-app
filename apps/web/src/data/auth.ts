import { getSupabase } from "./client";
import { isConfirmedAuthLoss } from "./authFailure";
import { isLiveData } from "./config";
import { clearAccessIssues } from "./accessIssues";
import type { AppRole, AuthVia, Session } from "../v2/session";

const FRESH_DISCORD_LOGIN_KEY = "v2-fresh-discord-login";

export type LiveMember = {
  id: string;
  publicCode: string;
  access: "pending" | "active" | "blocked";
  markTag: string | null;
  markBg: string;
  markFg: string;
  tables: number;
  nick: string;
  via: AuthVia;
  role: AppRole;
  avatarUrl: string | null;
  permissions: string[];
  isRoot: boolean;
  blockReason: "manual" | "discord_left" | "missing_redparty" | null;
  hasRequiredRole: boolean;
};

function roleOf(isRoot: boolean, permissions: string[]): AppRole {
  if (isRoot) return "root";
  if (permissions.includes("admin.people")) return "admin";
  return "member";
}

type DiscordCheck = {
  present: boolean;
  hasRequiredRole: boolean;
  error?: string;
};

export function markFreshDiscordLogin() {
  if (typeof sessionStorage !== "undefined") sessionStorage.setItem(FRESH_DISCORD_LOGIN_KEY, "1");
}

function takeFreshDiscordLogin() {
  if (typeof sessionStorage === "undefined") return false;
  const fresh = sessionStorage.getItem(FRESH_DISCORD_LOGIN_KEY) === "1";
  sessionStorage.removeItem(FRESH_DISCORD_LOGIN_KEY);
  return fresh;
}

export async function checkMyDiscordMember(): Promise<DiscordCheck | null> {
  const db = getSupabase();
  if (!db) return null;
  const { data, error } = await db.functions.invoke("discord-member-check", { body: {} });
  if (error) return { present: false, hasRequiredRole: false, error: error.message };
  return data as DiscordCheck;
}

export async function signInDiscord(redirectTo = `${window.location.origin}/auth/callback`) {
  const db = getSupabase();
  if (!db) return { error: "not-configured" as const };
  const { error } = await db.auth.signInWithOAuth({
    provider: "discord",
    options: { redirectTo, scopes: "identify email" },
  });
  return { error: error?.message };
}

export async function signOutLive() {
  clearAccessIssues();
  const db = getSupabase();
  if (db) await db.auth.signOut();
}

export async function sendPasswordReset(email: string) {
  const db = getSupabase();
  if (!db) return { error: "not-configured" as const };
  const next = email.trim();
  if (!next) return { error: "empty" as const };
  const { error } = await db.auth.resetPasswordForEmail(next, { redirectTo: window.location.origin });
  return { error: error?.message ?? null };
}

type MemberEntrySnapshot = {
  authUserId: string;
  member: LiveMember | null;
  discordCheck: DiscordCheck | null;
  requestStatus: "open" | "dismissed" | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate the complete response before it can grant access or trigger creation. */
function parseEntrySnapshot(value: unknown, authUserId: string): MemberEntrySnapshot {
  if (!record(value) || value.authUserId !== authUserId ||
      ![null, "open", "dismissed"].includes(value.requestStatus as string | null)) {
    throw new Error("invalid-entry-snapshot");
  }
  const check = value.discordCheck;
  if (check !== null && (!record(check) || typeof check.present !== "boolean" || typeof check.hasRequiredRole !== "boolean")) {
    throw new Error("invalid-entry-discord-check");
  }
  const m = value.member;
  if (m !== null && (!record(m) || typeof m.id !== "string" || !m.id || typeof m.publicCode !== "string" ||
      !["active", "blocked", "pending"].includes(m.access as string) || typeof m.nick !== "string" ||
      !["discord", "google", "email"].includes(m.via as string) || typeof m.isRoot !== "boolean" ||
      typeof m.hasRequiredRole !== "boolean" || !Array.isArray(m.permissions) ||
      !m.permissions.every(p => typeof p === "string") ||
      ![null, "manual", "discord_left", "missing_redparty"].includes(m.blockReason as string | null) ||
      !(m.markTag === null || typeof m.markTag === "string") || typeof m.markBg !== "string" ||
      typeof m.markFg !== "string" || !Number.isInteger(m.tables) || Number(m.tables) < 1 || Number(m.tables) > 30 ||
      !(m.avatarUrl === null || typeof m.avatarUrl === "string"))) {
    throw new Error("invalid-entry-member");
  }
  const member = m as Omit<LiveMember, "role"> | null;
  // Fail closed even on a malformed server response; the RPC enforces this too.
  if (member?.access === "active" && (!member.hasRequiredRole || member.blockReason !== null)) {
    throw new Error("inconsistent-entry-access");
  }
  return {
    authUserId,
    member: member ? { ...member, role: roleOf(member.isRoot, member.permissions) } : null,
    discordCheck: check as DiscordCheck | null,
    requestStatus: value.requestStatus as MemberEntrySnapshot["requestStatus"],
  };
}

async function loadEntrySnapshot(authUserId: string, signal: AbortSignal): Promise<MemberEntrySnapshot> {
  signal.throwIfAborted();
  const db = getSupabase();
  if (!db) throw new Error("not-configured");
  const { data, error } = await db.rpc("load_member_entry").abortSignal(signal);
  signal.throwIfAborted();
  if (error) throw error;
  return parseEntrySnapshot(data, authUserId);
}

export async function loadLiveMember(): Promise<LiveMember | null> {
  const db = getSupabase();
  if (!db) return null;
  const { data: auth, error } = await db.auth.getUser();
  if (error) throw error;
  if (!auth.user) return null;
  return (await loadEntrySnapshot(auth.user.id, new AbortController().signal)).member;
}

export function liveToSession(member: LiveMember): Session {
  return {
    nick: member.nick,
    access: member.access === "active" ? "active" : member.access === "pending" ? "profile" : "pending",
    via: member.via,
    role: member.role,
    permissions: member.permissions,
    memberId: member.id,
    markTag: member.markTag,
    markBg: member.markBg,
    markFg: member.markFg,
    tables: member.tables,
    avatarUrl: member.avatarUrl,
  };
}

export type LiveEntry =
  | { kind: "member"; session: Session }
  | {
      kind: "gate";
      nick: string;
      requestStatus: "open" | "dismissed" | null;
      requestKind: "join" | "restore";
      canRequest: boolean;
      reason: "manual" | "discord_left" | "missing_redparty" | "not_member" | null;
      avatarUrl: string | null;
    }
  | { kind: "none" };

export async function loadLiveEntry(signal = new AbortController().signal): Promise<LiveEntry> {
  const db = getSupabase();
  if (!db) return { kind: "none" };
  // A signed-out visitor can be detected locally; no remote auth check is needed.
  const { data: stored, error: storedError } = await db.auth.getSession();
  signal.throwIfAborted();
  if (storedError) { if (isConfirmedAuthLoss(storedError)) return { kind: "none" }; throw storedError; }
  if (!stored.session) return { kind: "none" };
  const { data: auth, error: authError } = await db.auth.getUser();
  signal.throwIfAborted();
  if (authError) { if (isConfirmedAuthLoss(authError)) return { kind: "none" }; throw authError; }
  if (!auth.user) return { kind: "none" };
  if (takeFreshDiscordLogin()) {
    // This can update roles/membership. Even on its reported failure, the
    // authoritative stored snapshot must finish before deciding access.
    await checkMyDiscordMember();
    signal.throwIfAborted();
  }
  let snapshot = await loadEntrySnapshot(auth.user.id, signal);
  if (!snapshot.member && snapshot.discordCheck?.present && snapshot.discordCheck.hasRequiredRole) {
    const { error } = await db.rpc("self_create_profile").abortSignal(signal);
    signal.throwIfAborted();
    if (error && !(error.code === "42501" && error.message === "self-create-disabled")) throw error;
    snapshot = await loadEntrySnapshot(auth.user.id, signal);
  }
  const { member, discordCheck: check } = snapshot;
  if (member?.access === "active") return { kind: "member", session: liveToSession(member) };
  const meta = auth.user.user_metadata ?? {};
  const nick = String(meta.full_name || meta.custom_claims || meta.user_name || meta.name || auth.user.email || "user");
  const requestKind = member ? "restore" : "join";
  return {
    kind: "gate",
    nick,
    requestStatus: snapshot.requestStatus,
    requestKind,
    canRequest: Boolean((member?.hasRequiredRole ?? check?.hasRequiredRole) && (member ? member.blockReason !== "manual" : true)),
    reason: member?.blockReason ?? "not_member",
    avatarUrl: typeof meta.avatar_url === "string" ? meta.avatar_url : null,
  };
}

export function liveAuthReady() {
  return isLiveData();
}

export async function setMemberAccess(memberId: string, access: "active" | "blocked" | "pending") {
  const db = getSupabase();
  if (!db) return { error: "not-configured" as const };
  const { error } = await db
    .from("members")
    .update({
      access_status: access,
      approved_at: access === "active" ? new Date().toISOString() : null,
    })
    .eq("id", memberId);
  return { error: error?.message };
}

export async function listPendingMembers() {
  const db = getSupabase();
  if (!db) return [];
  const { data } = await db
    .from("members")
    .select("id, public_code, access_status, mark_tag, created_at")
    .eq("access_status", "pending")
    .order("created_at", { ascending: true });
  return data ?? [];
}
