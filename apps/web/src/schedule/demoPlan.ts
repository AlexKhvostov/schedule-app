import { hoursOf, loadCapacity, weekdayOf } from "./capacity";
import { MARK_CATALOG, MARK_FG_DEFAULT } from "./markCatalog";
import { ME, type Mark } from "./marks";
import { limitsOfKind, loadMembers } from "./members";
import { capFor, emptyMonth, type Occupancy } from "./plan";

function demoMark(member: ReturnType<typeof loadMembers>[number]): Mark {
  return {
    t: member.mark.t,
    discord: member.discord,
    room: member.room,
    bg: member.mark.bg || MARK_CATALOG[member.mark.colorId]?.bg || ME.bg,
    fg: member.mark.fg || MARK_FG_DEFAULT,
    tables: member.tables ?? 11,
    memberId: member.id,
    avatarUrl: member.avatar,
    vipNitro: member.vipNitro,
    vipRegular: member.vipRegular,
  };
}

export function demoMonthPlan(year: number, monthIndex: number, variant: "nitro" | "regular", limit: string): Occupancy {
  const grid = emptyMonth(year, monthIndex);
  const people = loadMembers().filter((member) => {
    if (!member.appAccess || member.status !== "active" || !member.mark.t) return false;
    const play = member.plays?.find((item) => item.roomId === "winamax");
    return play ? limitsOfKind(play, variant).some((item) => item === limit) : member.limits.includes(limit);
  });

  // Seed only the local Demo fallback; saved edits continue to take precedence.
  const capacity = loadCapacity(variant);
  const pairOffset = Number(limit) + (variant === "regular" ? 3 : 0);
  grid.forEach((day, dayIndex) => {
    const weekday = weekdayOf(year, monthIndex, dayIndex + 1);
    const hours = hoursOf(capacity, limit, dayIndex + 1, weekday);
    day.forEach((cell, half) => {
      const hour = Math.floor(half / 2);
      // Quiet nights, varied daytime sessions, a consistent fully booked evening peak.
      const phase = (Math.floor(half / 4) + weekday + pairOffset) % 5;
      const ratio = hour < 6 ? 0 : hour >= 18 && hour < 20 ? 1 : phase / 4;
      const seats = capFor(half, hours);
      const rounding = ((dayIndex * 7 + half + pairOffset) % 4) / 4;
      const taken = Math.min(seats, people.length, Math.floor(seats * ratio + rounding));
      for (let level = 0; level < taken; level++) {
        const member = people[(dayIndex + Math.floor(half / 4) + level) % people.length];
        cell[level] = demoMark(member);
      }
    });
  });
  return grid;
}
