import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CET, formatHm, tzFromUtcOffset, savePlayerUtc } from "../schedule/cet";
import { loadMembers, memberOfSession } from "../schedule/members";
import { defaultCapacity, loadCapacity, saveCapacity, type VariantCapacityMap } from "../schedule/capacity";
import { ClubHourLoadProvider, useClubHourLoad } from "./ClubHourLoad";
import { isLiveData, supabaseUrl } from "../data/config";
import { priorityFiltersStorageKey } from "./priorityFilterPrefs";
import { distanceFiltersStorageKey } from "./distanceFilterPrefs";
import { slotHighlightStorageKey } from "./slotHighlightPrefs";
import { loadMyCabinet } from "../data/people";
import { loadCapacityLive, saveCapacityLive } from "../data/capacityLive";
import { subscribeConfigurationChanged } from "../data/scheduleConfiguration";
import { loadPrefs } from "./prefs";
import { setAppLanguage } from "../i18n";
import { V2Wait } from "./V2Wait";
import { writeSession, type Session } from "./session";
import { OnlineMenu } from "./OnlineMenu";
import { PersonAvatar } from "./PersonAvatar";
import { CompactMenu, CompactMenuGroup, CompactMenuItem } from "@/components/ui/compact-menu";
import { loadTheme, saveTheme, type UiTheme } from "./theme";
import { loadSlotTheme, SLOT_THEME_EVENT, slotThemeVars } from "../schedule/slotTheme";
import { usePlayerClock } from "./usePlayerClock";
import { canAccessDashboard, defaultShellPage, resolveShellPage, type ShellPage } from "./shellNavigation";
import "./appearance";
import { ClubLimitPaletteProvider } from "./ClubLimitPalette";

const Dashboard = lazy(() => import("../analytics").then((module) => ({ default: module.Dashboard })));
const V2Schedule = lazy(() => import("./V2Schedule").then((module) => ({ default: module.V2Schedule })));
const V2Priorities = lazy(() => import("./V2Priorities").then((module) => ({ default: module.V2Priorities })));
const V2Admin = lazy(() => import("./V2Admin").then((module) => ({ default: module.V2Admin })));
const RootLogs = lazy(() => import("./logs/RootLogs").then((module) => ({ default: module.RootLogs })));
const ApiAdmin = lazy(() => import("./api/ApiAdmin").then((module) => ({ default: module.ApiAdmin })));
const V2Distances = lazy(() => import("./V2Distances").then((module) => ({ default: module.V2Distances })));
const V2DistanceBook = lazy(() => import("./V2DistanceBook").then((module) => ({ default: module.V2DistanceBook })));
const V2Cabinet = lazy(() => import("./V2Cabinet").then((module) => ({ default: module.V2Cabinet })));
const V2Guild = lazy(() => import("./V2Guild").then((module) => ({ default: module.V2Guild })));
const V2ShadcnKit = lazy(() => import("./V2ShadcnKit").then((module) => ({ default: module.V2ShadcnKit })));
const V2BlocksKit = lazy(() => import("./V2BlocksKit").then((module) => ({ default: module.V2BlocksKit })));

type Props = {
  session: Session;
  cursor: Date;
  onCursorChange: (value: Date) => void;
  onSession: (session: Session) => void;
  onLogout: () => void;
};

function V2HeaderClock() {
  const [now, setNow] = useState(() => new Date());
  const clock = usePlayerClock();

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="v2-clock" title="CET">
      <span className="v2-clock-time v2-mono">{formatHm(now, CET)}</span>
      <span className="v2-clock-tag">CET</span>
      {clock.showLocal ? (
        <>
          <span className="v2-clock-extra v2-mono">{formatHm(now, tzFromUtcOffset(clock.utc))}</span>
          <span className="v2-clock-extra is-label">{clock.label}</span>
        </>
      ) : null}
    </div>
  );
}

type StaffItem = { key: ShellPage; label: string; icon: string; hint?: string };

export function V2Shell({ session, cursor, onCursorChange, onSession, onLogout }: Props) {
  return <ClubLimitPaletteProvider key={session.memberId ?? session.role}><ClubHourLoadProvider>
    <V2ShellContent session={session} cursor={cursor} onCursorChange={onCursorChange} onSession={onSession} onLogout={onLogout} />
  </ClubHourLoadProvider></ClubLimitPaletteProvider>;
}

function V2ShellContent({ session, cursor, onCursorChange, onSession, onLogout }: Props) {
  const { t, i18n } = useTranslation();
  const nick = session.nick;
  const priorityPreferencesKey = priorityFiltersStorageKey(session.memberId, isLiveData() ? supabaseUrl() : "demo");
  const distancePreferencesKey = distanceFiltersStorageKey(session.memberId, isLiveData() ? supabaseUrl() : "demo");
  const permissions = session.permissions ?? [];
  const isRoot = session.role === "root";
  const menuPermissions = useMemo(
    () => (!isLiveData() && !isRoot ? [...new Set([...permissions, "profile", "schedule", "priorities"])] : permissions),
    [isRoot, permissions],
  );
  const can = (permission: string) => isRoot || menuPermissions.includes(permission);
  const canGrid = session.access === "active" && can("schedule");
  const canProfile = can("profile");
  const canDashboard = canAccessDashboard({ isRoot, permissions: menuPermissions, access: session.access });
  const canPriorities = session.access === "active" && (can("priorities") || can("schedule"));
  const canPeople = can("admin.people");
  const canScheduleAdmin = can("schedule.manage");
  const isAdmin = isRoot || canPeople || canScheduleAdmin;
  const navigationContext = useMemo(
    () => ({ isRoot, permissions: menuPermissions, access: session.access }),
    [isRoot, menuPermissions, session.access],
  );
  const [page, setPage] = useState(() => resolveShellPage(navigationContext, typeof window === "undefined" ? "" : window.location.hash));
  const [menuOpen, setMenuOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [theme, setTheme] = useState<UiTheme>(() => (typeof window === "undefined" ? "dark" : loadTheme()));
  const [slotTheme, setSlotTheme] = useState(() => (typeof window === "undefined" ? null : loadSlotTheme()));
  const [capacity, setCapacity] = useState<VariantCapacityMap>(() => ({
    nitro: typeof window === "undefined" || isLiveData() ? defaultCapacity() : loadCapacity("nitro"),
    regular: typeof window === "undefined" || isLiveData() ? defaultCapacity() : loadCapacity("regular"),
  }));
  const [capacityReady, setCapacityReady] = useState(() => !isLiveData());
  const [capacityError, setCapacityError] = useState(false);
  const [capacityAttempt, setCapacityAttempt] = useState(0);
  const [adminVariant, setAdminVariant] = useState<"nitro" | "regular">(() => (typeof window === "undefined" ? "nitro" : loadPrefs().kinds[0]));
  const { map: hourLoad } = useClubHourLoad();
  const lang = i18n.language.startsWith("en") ? "en" : "ru";
  const demoMember = !isLiveData() ? memberOfSession(loadMembers(), session) : undefined;
  const avatarUrl = session.avatarUrl || demoMember?.avatar || null;
  const [presenceProfile, setPresenceProfile] = useState<{ memberId?: string; name?: string | null }>({});
  const presenceName = isLiveData() ? (presenceProfile.memberId === session.memberId ? presenceProfile.name : undefined) : demoMember?.name;
  const presenceNick = isLiveData() ? nick : demoMember?.discordDisplay || demoMember?.discord || nick;

  const menuRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const adminRef = useRef<HTMLDivElement>(null);
  const adminPaneRef = useRef<HTMLDivElement>(null);

  const goPage = (key: ShellPage) => {
    setPage(key);
    setMenuOpen(false);
    setAdminOpen(false);
    if (typeof window === "undefined") return;
    const hashes: Record<string, string> = {
      schedule: "schedule",
      priorities: "priorities",
      dashboard: "dashboard/points",
      cabinet: "cabinet",
      uikit: "uikit",
      blocks: "blocks",
      guild: "guild",
      "admin-people": "admin",
      "root-distance": "root-distance",
      "admin-distance": "admin-distance",
      "admin-schedule": "admin-schedule",
      "admin-root": "admin-root",
      "root-api": "root-api",
      "root-logs": "root-logs",
    };
    const nextHash = hashes[key];
    if (nextHash) window.location.hash = nextHash;
    else if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
  };

  const pages: StaffItem[] = [
    ...(canGrid ? [{ key: "schedule" as const, label: t("nav.schedule"), icon: "fa-calendar-days" }] : []),
    ...(canPriorities ? [{ key: "priorities" as const, label: t("nav.priorities"), icon: "fa-ranking-star" }] : []),
    ...(canDashboard ? [{ key: "dashboard" as const, label: t("nav.dashboard"), icon: "fa-chart-simple" }] : []),
  ];
  const brandTarget = defaultShellPage(navigationContext);
  const brandLabel = brandTarget === "schedule" ? t("nav.schedule") : brandTarget === "cabinet" ? t("nav.cabinet") : t("nav.menu");

  const clubItems: StaffItem[] = [
    ...(canPeople ? [{ key: "admin-people" as const, label: t("nav.adminPeople"), icon: "fa-users", hint: t("nav.adminPeopleHint") }] : []),
    ...(canPeople ? [{ key: "admin-distance" as const, label: t("nav.adminDistance"), icon: "fa-chart-column", hint: t("nav.adminDistanceHint") }] : []),
    ...(canScheduleAdmin ? [{ key: "admin-schedule" as const, label: t("nav.adminSchedule"), icon: "fa-sliders", hint: t("nav.adminScheduleHint") }] : []),
  ];
  const rootItems: StaffItem[] = isRoot
    ? [
        { key: "admin-root", label: t("nav.root"), icon: "fa-key", hint: t("nav.adminRootHint") },
        { key: "root-logs", label: t("nav.logs"), icon: "fa-list-ul", hint: t("nav.logsHint") },
        { key: "root-api", label: t("nav.api"), icon: "fa-plug", hint: t("nav.apiHint") },
        { key: "root-distance", label: t("nav.rootImport"), icon: "fa-file-csv", hint: t("nav.rootImportHint") },
        { key: "uikit", label: t("nav.uikit"), icon: "fa-swatchbook" },
        { key: "blocks", label: t("nav.uikitBlocks"), icon: "fa-layer-group" },
        { key: "guild", label: t("nav.guild"), icon: "fa-brands fa-discord" },
      ]
    : [];
  const staffOn = page.startsWith("admin") || page.startsWith("root-") || page === "uikit" || page === "blocks" || page === "guild";

  useEffect(() => {
    const fallback = defaultShellPage(navigationContext);
    if (page === "wait" && session.access === "active") setPage(fallback);
    if (page === "cabinet" && !canProfile) setPage(fallback);
    if (page === "schedule" && !canGrid) setPage(fallback);
    if (page === "priorities" && !canPriorities) setPage(fallback);
    if (page === "dashboard" && !canDashboard) setPage(fallback);
    if ((page === "admin-people" || page === "admin-distance") && !canPeople) setPage(fallback);
    if (page === "admin-schedule" && !canScheduleAdmin) setPage(fallback);
    if ((page === "root-api" || page === "root-logs") && !navigationContext.isRoot) setPage(fallback);
  }, [navigationContext, session.access, page, canProfile, canGrid, canPriorities, canDashboard, canPeople, canScheduleAdmin]);

  useEffect(() => {
    const sync = () => setPage(resolveShellPage(navigationContext, window.location.hash));
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [navigationContext]);

  useEffect(() => {
    if (isLiveData()) {
      if (!session.memberId) return;
      let alive = true;
      void loadMyCabinet(session.memberId).then((card) => {
        if (!alive) return;
        if (card) savePlayerUtc(card.extraUtc);
        setPresenceProfile({ memberId: session.memberId, name: card?.displayName });
      });
      return () => { alive = false; };
    }
    const mine = memberOfSession(loadMembers(), session);
    savePlayerUtc(mine?.extraUtc ?? 3);
  }, [session]);

  useEffect(() => {
    if (!isLiveData()) return;
    let alive = true;
    let generation = 0;
    const reload = () => {
      const ticket = ++generation;
      void Promise.all([loadCapacityLive("nitro"), loadCapacityLive("regular")]).then(([nitro, regular]) => {
        if (!nitro || !regular) throw new Error("capacity-unavailable");
        if (alive && ticket === generation) {
          setCapacity({ nitro, regular });
          setCapacityReady(true);
          setCapacityError(false);
        }
      }).catch(() => { if (alive && ticket === generation) setCapacityError(true); });
    };
    reload();
    const off = subscribeConfigurationChanged(reload);
    return () => { alive = false; ++generation; off(); };
  }, [capacityAttempt]);

  useEffect(() => {
    const sync = () => setSlotTheme(loadSlotTheme());
    window.addEventListener(SLOT_THEME_EVENT, sync);
    return () => window.removeEventListener(SLOT_THEME_EVENT, sync);
  }, []);

  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      const node = event.target as Node;
      if (!menuRef.current?.contains(node) && !paneRef.current?.contains(node)) setMenuOpen(false);
      if (!adminRef.current?.contains(node) && !adminPaneRef.current?.contains(node)) setAdminOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.dataset.uiTheme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const next: UiTheme = theme === "dark" ? "light" : "dark";
    saveTheme(next);
    setTheme(next);
  };

  return (
    <div className="v2-stage">
      <div
        className={`v2-root is-kit-base theme-${theme} flex min-h-0 flex-col overflow-hidden`}
        style={(slotTheme ? slotThemeVars(slotTheme) : undefined) as CSSProperties | undefined}
      >
        <header className={`v2-top has-bot${canDashboard ? " has-dashboard" : ""}`}>
          <div className="v2-top-start">
            <button
              type="button"
              className={`v2-brand${page === brandTarget ? " is-home" : ""}`}
              aria-label={brandLabel}
              title={brandLabel}
              onClick={() => goPage(brandTarget)}
            >
              <span className="v2-brand-mark v2-mono">RP</span>
              <span className="v2-brand-name">Red Party</span>
            </button>
            <nav className="v2-nav" aria-label={t("nav.menu")}>
              {pages.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`v2-nav-link${page === item.key ? " is-on" : ""}`}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => goPage(item.key)}
                >
                  <i className={`fa-solid ${item.icon}`} />
                  <span>{item.label}</span>
                </button>
              ))}
              <a
                className="v2-nav-link"
                href="https://redpartybot.com/"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("nav.botHint")}
                title={t("nav.botHint")}
              >
                <i className="fa-solid fa-robot" aria-hidden="true" />
                <span>{t("nav.bot")}</span>
              </a>
            </nav>
          </div>
          <V2HeaderClock />
          <div className="v2-top-end">
            {session.access === "active" && <OnlineMenu key={session.memberId ?? session.nick} memberId={session.memberId} nick={presenceNick} profileName={presenceName} avatarUrl={avatarUrl}
              winamaxNick={!isLiveData() ? demoMember?.plays?.find(play => play.roomId === "winamax")?.nick || demoMember?.room : undefined} />}
            {isAdmin ? (
              <div className="v2-staff" ref={adminRef}>
                <button
                  type="button"
                  className={`v2-staff-hit${adminOpen || staffOn ? " is-on" : ""}`}
                  aria-expanded={adminOpen}
                  aria-label={t("nav.adminOpen")}
                  onClick={() => {
                    setAdminOpen((open) => !open);
                    setMenuOpen(false);
                  }}
                >
                  <i className="fa-solid fa-shield-halved" />
                  <span>{t("nav.adminMenu")}</span>
                </button>
                {adminOpen &&
                  createPortal(
                    <CompactMenu
                      ref={adminPaneRef}
                      className={`is-kit theme-${theme}`}
                      style={{
                        position: "fixed",
                        top: (adminRef.current?.getBoundingClientRect().bottom ?? 0) + 8,
                        right: window.innerWidth - (adminRef.current?.getBoundingClientRect().right ?? 0),
                      }}
                    >
                      <CompactMenuGroup label={t("nav.club")}>
                        {clubItems.map((item) => (
                          <CompactMenuItem
                            key={item.key}
                            icon={item.icon}
                            label={item.label}
                            hint={item.hint}
                            active={page === item.key}
                            onClick={() => goPage(item.key)}
                          />
                        ))}
                      </CompactMenuGroup>
                      {rootItems.length ? (
                        <CompactMenuGroup label={t("nav.root")} tone="root">
                          {rootItems.map((item) => (
                            <CompactMenuItem
                              key={item.key}
                              icon={item.icon}
                              label={item.label}
                              hint={item.hint}
                              active={page === item.key}
                              onClick={() => goPage(item.key)}
                            />
                          ))}
                        </CompactMenuGroup>
                      ) : null}
                    </CompactMenu>,
                    document.body,
                  )}
              </div>
            ) : null}
            <div className="v2-account" ref={menuRef}>
              <button
                type="button"
                className={`v2-account-hit${menuOpen || page === "cabinet" ? " is-on" : ""}`}
                aria-label={nick}
                onClick={() => {
                  setMenuOpen((open) => !open);
                  setAdminOpen(false);
                }}
              >
                <PersonAvatar src={avatarUrl} label={nick} size="sm" />
              </button>
              {menuOpen &&
                createPortal(
                  <div
                    ref={paneRef}
                    className={`v2-account-menu is-kit theme-${theme}`}
                    style={{
                      position: "fixed",
                      top: (menuRef.current?.getBoundingClientRect().bottom ?? 0) + 8,
                      right: window.innerWidth - (menuRef.current?.getBoundingClientRect().right ?? 0),
                    }}
                  >
                    <div className="v2-account-who">
                      <b>{nick}</b>
                      <small>{t(isRoot ? "account.roleRoot" : isAdmin ? "account.roleAdmin" : session.role === "staff" ? "account.roleStaff" : "account.roleMember")}</small>
                    </div>
                    {canProfile ? (
                    <button type="button" className={`v2-account-cab${page === "cabinet" ? " is-on" : ""}`} onClick={() => goPage("cabinet")}>
                      <i className="fa-solid fa-id-card" />
                      <span>{t("nav.cabinet")}</span>
                      <i className="fa-solid fa-angle-right" />
                    </button>
                    ) : null}
                    <div className="v2-account-prefs">
                      <div className="v2-account-pref">
                        <span>{t("account.theme")}</span>
                        <div className="v2-toggle" role="group" aria-label={t("account.theme")}>
                          <button
                            type="button"
                            className={theme === "dark" ? "is-on" : ""}
                            aria-pressed={theme === "dark"}
                            title={t("theme.toDark")}
                            onClick={() => theme !== "dark" && toggleTheme()}
                          >
                            <i className="fa-solid fa-moon" />
                          </button>
                          <button
                            type="button"
                            className={theme === "light" ? "is-on" : ""}
                            aria-pressed={theme === "light"}
                            title={t("theme.toLight")}
                            onClick={() => theme !== "light" && toggleTheme()}
                          >
                            <i className="fa-solid fa-sun" />
                          </button>
                        </div>
                      </div>
                      <div className="v2-account-pref">
                        <span>{t("account.language")}</span>
                        <div className="v2-toggle" role="group" aria-label={t("account.language")}>
                          {(["ru", "en"] as const).map((code) => (
                            <button
                              key={code}
                              type="button"
                              className={lang === code ? "is-on" : ""}
                              aria-pressed={lang === code}
                              onClick={() => setAppLanguage(code)}
                            >
                              {code.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>,
                  document.body,
                )}
            </div>
          </div>
        </header>
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="min-h-0 flex-1" aria-busy="true" />}>
          {canDashboard && page === "dashboard" && <Dashboard key={session.memberId ?? session.nick} />}
          {page === "wait" && <V2Wait session={session} onSession={onSession} onCabinet={() => goPage(canProfile ? "cabinet" : brandTarget)} />}
          {canProfile && page === "cabinet" && (
            <div className="v2-cab-stage min-h-0 flex-1 overflow-auto">
              <V2Cabinet
                session={session}
                onLogout={onLogout}
                onSent={() => {
                  if (session.access === "active") return;
                  const next = { ...session, access: "pending" as const };
                  writeSession(next);
                  onSession(next);
                  setPage("wait");
                }}
              />
            </div>
          )}
          {!capacityReady && ((canGrid && page === "schedule") || (canScheduleAdmin && page === "admin-schedule")) && (
            <div className="p-4" role={capacityError ? "alert" : "status"}>
              {t(capacityError ? "admin.capacity.loadErr" : "admin.capacity.loading")}
              {capacityError && <button type="button" className="v2-ctrl ml-3 px-3" onClick={() => setCapacityAttempt(value => value + 1)}>{t("admin.capacity.retry")}</button>}
            </div>
          )}
          {canGrid && page === "schedule" && capacityReady && (
            <V2Schedule
              key={session.memberId ?? session.nick}
              skin="theme"
              cursor={cursor}
              onCursorChange={onCursorChange}
              capacity={capacity}
              hourLoad={hourLoad}
              memberId={session.memberId}
              selfProfile={session}
              highlightPreferencesKey={slotHighlightStorageKey(session.memberId, isLiveData() ? supabaseUrl() : "demo")}
              canActAs={isAdmin}
              canManagePeople={canPeople}
            />
          )}
          {isRoot && page === "uikit" && (
            <div className="min-h-0 flex-1 overflow-auto">
              <V2ShadcnKit theme={theme} />
            </div>
          )}
          {isRoot && page === "blocks" && (
            <div className="min-h-0 flex-1 overflow-auto">
              <V2BlocksKit />
            </div>
          )}
          {canPriorities && page === "priorities" && <V2Priorities key={priorityPreferencesKey ?? nick} preferencesKey={priorityPreferencesKey} canManageDemo={canPeople || isRoot} author={nick} />}
          {isRoot && page === "guild" && <V2Guild />}
          {isRoot && page === "root-logs" && <div className="min-h-0 flex-1 overflow-auto"><RootLogs /></div>}
          {isRoot && page === "root-api" && <div className="min-h-0 flex-1 overflow-auto"><ApiAdmin /></div>}
          {canPeople && page === "admin-distance" && (
            <div className="min-h-0 flex-1 overflow-auto">
              <V2DistanceBook key={distancePreferencesKey ?? nick} preferencesKey={distancePreferencesKey} />
            </div>
          )}
          {isRoot && page === "root-distance" && (
            <div className="min-h-0 flex-1 overflow-auto">
              <V2Distances />
            </div>
          )}
          {((page === "admin-people" && canPeople) || (page === "admin-schedule" && canScheduleAdmin && capacityReady) || (page === "admin-root" && isRoot)) && (
            <div className="min-h-0 flex-1 overflow-auto">
              <V2Admin
                isRoot={isRoot}
                section={page === "admin-root" ? "root" : page === "admin-schedule" ? "schedule" : "people"}
                variant={adminVariant}
                capacity={capacity[adminVariant]}
                onVariantChange={setAdminVariant}
                onCapacityChange={async (next, limit) => {
                  // Save only the edited pair; untouched limits must not overwrite newer settings.
                  if (isLiveData()) {
                    const result = await saveCapacityLive(adminVariant, { [limit]: next[limit] });
                    if (result.error) throw new Error(result.error);
                  } else {
                    saveCapacity(next, adminVariant);
                  }
                  setCapacity(current => ({ ...current, [adminVariant]: next }));
                }}
              />
            </div>
          )}
          </Suspense>
        </div>
        <footer className="v2-app-foot">Red Party</footer>
      </div>
    </div>
  );
}
