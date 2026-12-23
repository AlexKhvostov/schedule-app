import { useTranslation } from "react-i18next";
import { discordProfileLinks } from "./discordProfile";
import "./discordProfileActions.css";

/** External navigation is available only through explicit actions in the internal player card. */
export function DiscordProfileActions({ discordId, name }: { discordId?: string | null; name: string }) {
  const { t } = useTranslation();
  const links = discordProfileLinks(discordId);
  if (!links) return null;
  return <div className="v2-discord-actions">
    <a className="v2-ctrl v2-discord-profile-app" href={links.app}
      title={t("discordProfile.app", { name })} aria-label={t("discordProfile.app", { name })}>
      <i className="fa-brands fa-discord" aria-hidden="true" />
      {t("discordProfile.profile")}
    </a>
    <a className="v2-ctrl v2-discord-profile-browser" href={links.browser} target="_blank" rel="noopener noreferrer"
      title={t("discordProfile.browser", { name })} aria-label={t("discordProfile.browser", { name })}>
      <i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
      {t("discordProfile.web")}
    </a>
  </div>;
}
