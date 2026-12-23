/** Keep IDs as strings: Discord snowflakes exceed JavaScript's safe integer range. */
export function discordProfileLinks(value: unknown) {
  if (typeof value !== "string") return null;
  const id = value.trim();
  if (!/^[1-9]\d{0,21}$/.test(id)) return null;
  return { browser: `https://discord.com/users/${id}`, app: `discord://-/users/${id}` };
}
