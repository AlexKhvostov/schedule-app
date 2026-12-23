import { requestWithDeadline } from "./readDeadline";
import { asVip, type Mark } from "../schedule/marks";
import { emptyMonth, type Occupancy } from "../schedule/plan";
import { getSupabase } from "./client";
import { kindIdOf, loadKinds } from "./kinds";
import { loadRoomNicks } from "./plays";

export type OccupancyRow = {
  id: string;
  member_id: string;
  kind_id: string;
  slot_date: string;
  half: number;
  level: number;
  tables: number;
};

export type MonthGridsResult = {
  grids: Record<string, Occupancy>;
  error?: string;
};

export type ScheduleVariant = "nitro" | "regular";
export type MonthLoadProgress = { completedPages: number; totalPages: number | null };
export type MonthGridStore = Record<string, Occupancy>;
export type MultiMonthGridsResult = {
  grids: MonthGridStore;
  loaded: ScheduleVariant[];
  errors: Partial<Record<ScheduleVariant, string>>;
};

export function monthGridKey(variant: ScheduleVariant, limit: string) {
  return `${variant}:${limit}`;
}

export function gridsForVariant(store: MonthGridStore, variant: ScheduleVariant, limits: string[]) {
  return Object.fromEntries(
    limits.flatMap((limit) => {
      const grid = store[monthGridKey(variant, limit)];
      return grid ? [[limit, grid] as const] : [];
    }),
  );
}

export function replaceVariantGrids(
  store: MonthGridStore,
  variant: ScheduleVariant,
  grids: Record<string, Occupancy>,
) {
  const next = { ...store };
  for (const [limit, grid] of Object.entries(grids)) next[monthGridKey(variant, limit)] = grid;
  return next;
}

export type OccupancyChange = {
  kindId?: string;
  slotDate?: string;
  memberId?: string;
};

export type OwnSlot = {
  day: number;
  half: number;
  level: number;
  tables?: number;
};

const OCCUPANCY_PAGE = 1000;

export function clampTables(value: number | null | undefined, fallback = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(30, Math.max(1, Math.round(n)));
}

export function ymRange(year: number, monthIndex: number) {
  const from = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`;
  const last = new Date(year, monthIndex + 1, 0).getDate();
  const to = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

function slotDate(year: number, monthIndex: number, day: number) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function asSlotJson(year: number, monthIndex: number, slots: OwnSlot[]) {
  return slots.map((slot) => ({
    date: slotDate(year, monthIndex, slot.day),
    half: slot.half,
    level: slot.level,
    tables: slot.tables != null ? clampTables(slot.tables) : undefined,
  }));
}

async function fetchOccupancyRows(
  from: string,
  to: string,
  kindIds: string[],
): Promise<{ rows: OccupancyRow[]; error?: string }> {
  const db = getSupabase();
  if (!db) return { rows: [] };
  const rows: OccupancyRow[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await db
      .from("occupancy")
      .select("id, member_id, kind_id, slot_date, half, level, tables")
      .gte("slot_date", from)
      .lte("slot_date", to)
      .in("kind_id", kindIds)
      .order("kind_id", { ascending: true })
      .order("slot_date", { ascending: true })
      .order("half", { ascending: true })
      .order("level", { ascending: true })
      .range(offset, offset + OCCUPANCY_PAGE - 1);
    if (error) return { rows, error: error.message };
    const page = (data ?? []) as OccupancyRow[];
    rows.push(...page);
    if (page.length < OCCUPANCY_PAGE) return { rows };
    offset += OCCUPANCY_PAGE;
    if (offset > 50_000) return { rows };
  }
}

export type MonthScheduleRow = {
  member_id: string;
  limit_id: string;
  slot_date: string;
  half: number;
  level: number;
  tables: number;
  mark_tag: string | null;
  mark_bg: string | null;
  mark_fg: string | null;
  member_tables: number | null;
  discord: string | null;
  room_nick: string | null;
  avatar_url: string | null;
  username: string | null;
  global_name: string | null;
  grid_priority: number | null;
  vip_nitro: number | null;
  vip_regular: number | null;
};

export type MemberOccupiedSlot = {
  variant: ScheduleVariant;
  limit: string;
  dayIdx: number;
  half: number;
};

/** Свои слоты по всем лимитам варианта — даже если лимит не в фильтре сетки. */
export async function loadMemberOccupiedSlots(
  year: number,
  monthIndex: number,
  variant: "nitro" | "regular",
  memberId: string,
): Promise<MemberOccupiedSlot[] | null> {
  const db = getSupabase();
  if (!db || !memberId) return null;
  const kinds = await loadKinds();
  const wanted = kinds.filter((row) => row.variantId === variant);
  if (!wanted.length) return [];
  const { from, to } = ymRange(year, monthIndex);
  const { data, error } = await db
    .from("occupancy")
    .select("kind_id, slot_date, half")
    .eq("member_id", memberId)
    .gte("slot_date", from)
    .lte("slot_date", to)
    .in(
      "kind_id",
      wanted.map((row) => row.id),
    );
  if (error) return null;
  const kindById = new Map(wanted.map((item) => [item.id, item]));
  const rows: MemberOccupiedSlot[] = [];
  for (const row of data ?? []) {
    const kind = kindById.get(row.kind_id);
    if (!kind) continue;
    const dayIdx = Number(String(row.slot_date).slice(8, 10)) - 1;
    const half = Number(row.half);
    if (dayIdx < 0 || half < 0 || half > 47) continue;
    rows.push({ variant, limit: kind.limitId, dayIdx, half });
  }
  return rows;
}

function missingMonthRpc(message?: string) {
  return Boolean(message && /load_month_schedule|Could not find the function/i.test(message));
}

export function markFromScheduleRow(row: Pick<MonthScheduleRow, "member_id" | "mark_tag" | "mark_bg" | "mark_fg" | "member_tables" | "discord" | "room_nick" | "avatar_url" | "username" | "global_name" | "grid_priority" | "vip_nitro" | "vip_regular">): Mark {
  return {
    t: row.mark_tag ?? "",
    discord: row.global_name || row.username || row.discord || "",
    room: row.room_nick ?? "",
    bg: row.mark_bg ?? "",
    fg: row.mark_fg ?? "",
    tables: clampTables(row.member_tables),
    memberId: row.member_id,
    avatarUrl: row.avatar_url ?? "",
    username: row.username ?? "",
    globalName: row.global_name ?? "",
    priority: typeof row.grid_priority === "number" && row.grid_priority > 0 ? row.grid_priority : null,
    vipNitro: asVip(row.vip_nitro) || null,
    vipRegular: asVip(row.vip_regular) || null,
  };
}

function paintScheduleRows(grids: Record<string, Occupancy>, rows: MonthScheduleRow[]) {
  const marks = new Map<string, Mark>();
  for (const row of rows) {
    if (!marks.has(row.member_id)) marks.set(row.member_id, markFromScheduleRow(row));
    const dayIdx = Number(String(row.slot_date).slice(8, 10)) - 1;
    const grid = grids[row.limit_id];
    const half = Number(row.half);
    const level = Number(row.level);
    if (!grid?.[dayIdx] || half < 0 || half > 47 || level < 0) continue;
    const cell = grid[dayIdx][half] ?? [];
    const next = cell.slice();
    while (next.length <= level) next.push(null);
    const face = marks.get(row.member_id);
    next[level] = face ? { ...face, tables: clampTables(row.tables, face.tables) } : null;
    grid[dayIdx][half] = next;
  }
}

async function loadMonthGridsLegacy(
  year: number,
  monthIndex: number,
  variant: "nitro" | "regular",
  limits: string[],
  grids: Record<string, Occupancy>,
): Promise<MonthGridsResult> {
  const db = getSupabase();
  if (!db) return { grids };
  const kinds = await loadKinds();
  const wanted = kinds.filter((row) => row.variantId === variant && limits.includes(row.limitId));
  if (!wanted.length) return { grids };
  const { from, to } = ymRange(year, monthIndex);
  const ids = wanted.map((row) => row.id);
  const { rows, error } = await fetchOccupancyRows(from, to, ids);
  if (error) return { grids, error };
  const memberIds = [...new Set(rows.map((row) => row.member_id))];
  if (!memberIds.length) return { grids };
  const [{ data: people, error: peopleErr }, { data: idents, error: identErr }, roomNicks] = await Promise.all([
    db.from("members").select("id, mark_tag, mark_bg, mark_fg, tables, grid_priority, vip_nitro, vip_regular").in("id", memberIds),
    db.from("identities").select("member_id, provider_uid, username, display_name, guild_nick, avatar_url").eq("provider", "discord").in("member_id", memberIds),
    loadRoomNicks(memberIds),
  ]);
  if (peopleErr) return { grids, error: peopleErr.message };
  if (identErr) return { grids, error: identErr.message };
  const discordIds = [...new Set((idents ?? []).map((row) => row.provider_uid).filter(Boolean))];
  const { data: discord, error: discordErr } = discordIds.length
    ? await db.from("discord_members").select("discord_id, guild_nick, global_name, username, avatar_url").in("discord_id", discordIds)
    : { data: [] as { discord_id: string; guild_nick: string | null; global_name: string | null; username: string | null; avatar_url: string | null }[], error: null };
  if (discordErr) return { grids, error: discordErr.message };
  const identByMember = new Map((idents ?? []).map((row) => [row.member_id, row]));
  const discordById = new Map((discord ?? []).map((row) => [row.discord_id, row]));
  const marks = new Map<string, Mark>();
  const kindById = new Map(wanted.map((item) => [item.id, item]));
  for (const person of people ?? []) {
    const ident = identByMember.get(person.id);
    const snap = ident?.provider_uid ? discordById.get(ident.provider_uid) : undefined;
    marks.set(person.id, {
      t: person.mark_tag ?? "",
      discord: snap?.global_name || ident?.display_name || snap?.username || ident?.username || "",
      room: roomNicks.get(person.id) ?? "",
      bg: person.mark_bg,
      fg: person.mark_fg,
      tables: clampTables(person.tables),
      memberId: person.id,
      discordId: ident?.provider_uid || undefined,
      avatarUrl: snap?.avatar_url || ident?.avatar_url || "",
      username: snap?.username || ident?.username || "",
      globalName: snap?.global_name || ident?.display_name || "",
      priority: typeof person.grid_priority === "number" && person.grid_priority > 0 ? person.grid_priority : null,
      vipNitro: asVip(person.vip_nitro) || null,
      vipRegular: asVip(person.vip_regular) || null,
    });
  }
  for (const row of rows) {
    const kind = kindById.get(row.kind_id);
    if (!kind) continue;
    const dayIdx = Number(row.slot_date.slice(8, 10)) - 1;
    const grid = grids[kind.limitId];
    if (!grid?.[dayIdx]) continue;
    const cell = grid[dayIdx][row.half] ?? [];
    const next = cell.slice();
    while (next.length <= row.level) next.push(null);
    const face = marks.get(row.member_id);
    next[row.level] = face ? { ...face, tables: clampTables(row.tables, face.tables) } : null;
    grid[dayIdx][row.half] = next;
  }
  return { grids };
}

export async function loadMonthGrids(
  year: number,
  monthIndex: number,
  variant: ScheduleVariant,
  limits: string[],
  onProgress?: (progress: MonthLoadProgress) => void,
): Promise<MonthGridsResult | null> {
  const db = getSupabase();
  if (!db) return null;
  const grids = Object.fromEntries(limits.map((limit) => [limit, emptyMonth(year, monthIndex)]));
  if (!limits.length) return { grids };
  const rows: MonthScheduleRow[] = [];
  let completedPages = 0;
  let pageSize = OCCUPANCY_PAGE;
  for (;;) {
    // Table-returning RPCs are capped by the Data API just like table selects.
    // Unique seat coordinates keep page boundaries deterministic.
    const { data, error, count } = await db.rpc("load_month_schedule", {
      p_year: year,
      p_month: monthIndex + 1,
      p_variant: variant,
      p_limit_ids: limits,
    }, { count: "exact" })
      .order("limit_id", { ascending: true })
      .order("slot_date", { ascending: true })
      .order("half", { ascending: true })
      .order("level", { ascending: true })
      .range(rows.length, rows.length + OCCUPANCY_PAGE - 1);
    if (error) {
      if (!rows.length && missingMonthRpc(error.message)) {
        return loadMonthGridsLegacy(year, monthIndex, variant, limits, grids);
      }
      return { grids, error: error.message };
    }
    const page = (data ?? []) as MonthScheduleRow[];
    rows.push(...page);
    if (!page.length && count != null && rows.length < count) {
      return { grids, error: "schedule-conflict" };
    }
    if (!completedPages && page.length) pageSize = page.length;
    ++completedPages;
    const done = !page.length || (count != null && rows.length >= count);
    onProgress?.({
      completedPages,
      totalPages: done ? completedPages : count == null ? null : completedPages + Math.ceil((count - rows.length) / pageSize),
    });
    // Use the actual returned length: the server may have a lower page cap.
    // Without a count, an empty page is the only reliable end marker.
    if (done) {
      paintScheduleRows(grids, rows);
      return { grids };
    }
  }
}

export async function loadMultiMonthGrids(
  year: number,
  monthIndex: number,
  variants: ScheduleVariant[],
  limits: string[],
  loader: typeof loadMonthGrids = loadMonthGrids,
  onProgress?: (progress: MonthLoadProgress) => void,
): Promise<MultiMonthGridsResult> {
  const selected = [...new Set(variants)].filter((variant): variant is ScheduleVariant =>
    variant === "nitro" || variant === "regular",
  );
  const progress = new Map(selected.map((variant) => [variant, { completedPages: 0, totalPages: null } as MonthLoadProgress]));
  const report = (variant: ScheduleVariant, next: MonthLoadProgress) => {
    progress.set(variant, next);
    const values = [...progress.values()];
    onProgress?.({
      completedPages: values.reduce((sum, value) => sum + value.completedPages, 0),
      totalPages: values.every((value) => value.totalPages !== null)
        ? values.reduce((sum, value) => sum + (value.totalPages ?? 0), 0) : null,
    });
  };
  const results = await Promise.all(
    selected.map(async (variant) => {
      try {
        return { variant, result: await loader(year, monthIndex, variant, limits, (next) => report(variant, next)) };
      } catch (error) {
        return { variant, error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
  let grids: MonthGridStore = {};
  const loaded: ScheduleVariant[] = [];
  const errors: Partial<Record<ScheduleVariant, string>> = {};
  for (const item of results) {
    if ("error" in item) {
      errors[item.variant] = item.error;
      continue;
    }
    if (!item.result) {
      errors[item.variant] = "not-configured";
      continue;
    }
    if (item.result.error) {
      errors[item.variant] = item.result.error;
      continue;
    }
    grids = replaceVariantGrids(grids, item.variant, item.result.grids);
    loaded.push(item.variant);
  }
  return { grids, loaded, errors };
}

export async function applyOwnSlots(input: {
  memberId: string;
  limit: string;
  variant: "nitro" | "regular";
  year: number;
  monthIndex: number;
  place: OwnSlot[];
  remove: OwnSlot[];
}) {
  // Keep the existing API, but never fall back to partial per-seat writes.
  return applyScheduleEdit({ ...input, foreign: [] });
}

export async function placeSlot(input: {
  memberId: string;
  limit: string;
  variant: "nitro" | "regular";
  year: number;
  monthIndex: number;
  day: number;
  half: number;
  level: number;
  tables: number;
}) {
  return applyOwnSlots({
    memberId: input.memberId,
    limit: input.limit,
    variant: input.variant,
    year: input.year,
    monthIndex: input.monthIndex,
    place: [{ day: input.day, half: input.half, level: input.level, tables: input.tables }],
    remove: [],
  });
}

export async function removeSlot(input: {
  memberId: string;
  limit: string;
  variant: "nitro" | "regular";
  year: number;
  monthIndex: number;
  day: number;
  half: number;
  level: number;
}) {
  return applyOwnSlots({
    memberId: input.memberId,
    limit: input.limit,
    variant: input.variant,
    year: input.year,
    monthIndex: input.monthIndex,
    place: [],
    remove: [{ day: input.day, half: input.half, level: input.level }],
  });
}

export async function removeForeignSlots(input: {
  limit: string;
  variant: "nitro" | "regular";
  slots: { date: string; half: number; level: number }[];
}) {
  const db = getSupabase();
  if (!db) return { error: "not-configured" as const };
  const kindId = await kindIdOf(input.limit, input.variant);
  if (!kindId) return { error: "unknown-kind" as const };
  const { error } = await db.rpc("remove_foreign_slots", {
    p_kind_id: kindId,
    p_slots: input.slots,
  });
  return { error: error?.message };
}

/** Every gesture is one transaction. Never fall back to separate writes. */
export async function applyScheduleEdit(input: {
  memberId: string;
  limit: string;
  variant: ScheduleVariant;
  year: number;
  monthIndex: number;
  place: OwnSlot[];
  remove: OwnSlot[];
  foreign: { date: string; half: number; level: number; memberId: string }[];
  /** Present together for the event-driven client; legacy atomic helpers remain compatible. */
  operationId?: string;
  expected?: { date: string; half: number; level: number; member_id: string | null; tables: number | null }[];
}) {
  if (Boolean(input.operationId) !== Boolean(input.expected)) return { error: "invalid-range" };
  const db = getSupabase();
  if (!db) return { error: "not-configured" };
  const kindId = await kindIdOf(input.limit, input.variant);
  if (!kindId) return { error: "unknown-kind" };
  try {
    const { error, status } = await requestWithDeadline(async signal => await db.rpc(input.expected ? "apply_schedule_edit_v2" : "apply_schedule_edit", {
      ...(input.expected ? { p_operation_id: input.operationId, p_expected: input.expected } : {}),
      p_kind_id: kindId,
      p_member_id: input.memberId,
      p_place: asSlotJson(input.year, input.monthIndex, input.place),
      p_remove: asSlotJson(input.year, input.monthIndex, input.remove),
      p_foreign: input.foreign.map((slot) => ({
        date: slot.date, half: slot.half, level: slot.level, member_id: slot.memberId,
      })),
    }).abortSignal(signal), 20000);
    // A transport failure cannot tell whether the transaction committed. Its operation ID
    // must be retained by the caller for safe reconciliation/retry, never replaced blindly.
    const conflict = error && ["PT409", "40001", "40P01", "23505"].includes(error.code);
    const unknown = Boolean(input.expected && error && !conflict && (status === 0 || status >= 500 || status === 408));
    return { error: conflict ? "schedule-conflict" : unknown ? "schedule-write-unknown" : error?.message };
  } catch (cause) {
    return { error: input.expected ? "schedule-write-unknown" : cause instanceof Error ? cause.message : "save-error" };
  }
}

export function subscribeOccupancy(onChange: (change: OccupancyChange) => void) {
  const db = getSupabase();
  if (!db) return () => {};
  const channel = db
    .channel("occupancy-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "occupancy" }, (payload) => {
      const row = (payload.new && Object.keys(payload.new).length ? payload.new : payload.old) as Partial<OccupancyRow>;
      onChange({
        kindId: row?.kind_id,
        slotDate: row?.slot_date,
        memberId: row?.member_id,
      });
    })
    .subscribe();
  return () => {
    void db.removeChannel(channel);
  };
}
