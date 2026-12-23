import { describe, expect, it } from "vitest";
import { discordProfileLinks } from "./discordProfile";

describe("Discord profile destinations", () => {
  it("preserves the exact ID without number rounding and supports shorter Demo IDs", () => {
    expect(discordProfileLinks(" 406139198957944843 ")).toEqual({
      browser: "https://discord.com/users/406139198957944843", app: "discord://-/users/406139198957944843",
    });
    expect(discordProfileLinks("104820339201")?.browser).toBe("https://discord.com/users/104820339201");
  });
  it.each([undefined, null, "", "—", "0", "00123", 406139198957944843, "nickname", "123/456", "123?x=1", "javascript:alert(1)", "1".repeat(23)])("does not invent a destination for %s", value => {
    expect(discordProfileLinks(value)).toBeNull();
  });
});
