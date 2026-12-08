export function entryFixture(member: Record<string, unknown> = {}, authUserId = "auth-self") {
  return {
    authUserId, requestStatus: null, discordCheck: null,
    member: {
      id: "member-0", publicCode: "Self", access: "active", nick: "Self", via: "email",
      markTag: "AA", markBg: "#468ec6", markFg: "#ffffff", tables: 1, avatarUrl: null,
      isRoot: false, permissions: ["schedule", "profile"], hasRequiredRole: true, blockReason: null,
      ...member,
    },
  };
}
