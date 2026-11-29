import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { HashRouter, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useApi, type Church, type Ministry, type Session } from "./api";
import { resetDemo } from "./api/demo";
import { clearChurchLink, forgetChurchLook, lastChurchLook, readChurchLink, rememberChurchLook } from "./api/churchChoice";
import { DEFAULT_MINISTRIES } from "./lib/ministries";
import { DEFAULT_BRANDING } from "./lib/brandingDefaults";
import { Logo, pickBranding, useBranding } from "./lib/branding";
import { Icon } from "./components/Icon";
import { SignIn } from "./pages/SignIn";
import { ChooseChurch } from "./pages/ChooseChurch";
import { MyPage } from "./pages/MyPage";
import { Dashboard } from "./pages/Dashboard";
import { Directory } from "./pages/Directory";
import { Events } from "./pages/Events";
import { EventDetail } from "./pages/EventDetail";
import { Followups } from "./pages/Followups";
import { Hours } from "./pages/Hours";
import { Manage } from "./pages/Manage";
import { Churches } from "./pages/Churches";
import { Help, helpRoleOf } from "./pages/Help";
import { Welcome } from "./components/Welcome";
import { ResetPasswordPrompt } from "./components/Password";

interface AppState {
  session: Session;
  church: Church | null;
  ministries: Ministry[];
  reloadMinistries: () => Promise<void>;
  refreshSession: () => Promise<void>;
  switchChurch: (id: string) => Promise<void>;
}
const AppContext = createContext<AppState | null>(null);
export function useAppState(): AppState {
  const s = useContext(AppContext);
  if (!s) throw new Error("AppContext missing");
  return s;
}

export function App() {
  const api = useApi();
  const { setSaved } = useBranding();
  const [linkSlug, setLinkSlug] = useState<string | null>(() => readChurchLink());
  const [linkChurch, setLinkChurch] = useState<Church | null | undefined>(undefined);
  // The church this browser last used (kept after signing out), and its current look once it's checked.
  const [lastLook, setLastLook] = useState(() => lastChurchLook());
  const [homeChurch, setHomeChurch] = useState<Church | null | undefined>(undefined);
  const lastSlug = lastLook?.slug ?? null;
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [ministries, setMinistries] = useState<Ministry[]>(DEFAULT_MINISTRIES);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try { setSession(await api.getSession()); setLoadError(null); }
    catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); setSession(null); }
  }, [api]);
  useEffect(() => { void refresh(); return api.onAuthChange(() => void refresh()); }, [api, refresh]);

  // A church link opened in a tab that already has the app open only changes the part after #, which doesn't
  // reload the page, so watch for it too.
  useEffect(() => {
    const onHash = () => {
      if (!/^#\/c\//i.test(window.location.hash)) return;
      const slug = readChurchLink();
      // Reset the lookup with the slug, so nothing acts on the previous link's result.
      setLinkSlug((prev) => { if (prev !== slug) setLinkChurch(undefined); return slug; });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // The church behind a link like /#/c/st-marys: show its look on the sign-in page.
  useEffect(() => {
    setLinkChurch(undefined);
    if (!linkSlug) { setLinkChurch(null); return; }
    let live = true;
    api.getChurchBySlug(linkSlug).then((c) => { if (live) setLinkChurch(c); }, () => { if (live) setLinkChurch(null); });
    return () => { live = false; };
  }, [api, linkSlug]);

  // Without a link, a returning person sees the sign-in page of the church they last used here.
  // Its look is fetched fresh (the public sign-in look only) in case an admin changed it since.
  const signedOut = session === null;
  useEffect(() => {
    setHomeChurch(undefined);
    if (!signedOut || linkSlug || !lastSlug) return;
    let live = true;
    api.getChurchBySlug(lastSlug).then((c) => {
      if (!live) return;
      if (c) { rememberChurchLook(c); setLastLook(lastChurchLook()); } // keep the latest look for next time
      else { forgetChurchLook(); setLastLook(null); } // renamed or removed: fall back to the app's own look
      setHomeChurch(c);
    }, () => { /* offline: keep the remembered look */ });
    return () => { live = false; };
  }, [api, signedOut, linkSlug, lastSlug]);

  // Once signed in with a church link, join that church (or just switch to it).
  useEffect(() => {
    if (!session || !linkSlug || linkChurch === undefined) return;
    const slug = linkSlug;
    setLinkSlug(null); clearChurchLink();
    if (window.location.hash.startsWith("#/c/")) history.replaceState(null, "", window.location.pathname + window.location.search);
    if (!linkChurch?.active) return;
    const member = session.memberships.find((m) => m.church.slug === slug);
    (async () => {
      try {
        if (member) api.setCurrentChurch(member.church.id); else await api.joinChurch(slug);
      } catch (e) { setLoadError(e instanceof Error ? e.message : String(e)); }
      await refresh();
    })();
  }, [api, session, linkSlug, linkChurch, refresh]);

  const churchId = session?.current?.id ?? null;
  const reloadMinistries = useCallback(async () => {
    if (!churchId) return;
    try { setMinistries(await api.listMinistries()); } catch { /* keep the last list */ }
  }, [api, churchId]);
  useEffect(() => { void reloadMinistries(); }, [reloadMinistries]);

  // Show the current church's look. Signed out, show the linked church's look, or else the look of the
  // church last used in this browser (the remembered one until it's checked).
  const signedOutLook = linkSlug ? linkChurch : homeChurch === undefined ? lastLook : homeChurch;
  const lookFrom = session?.current ?? (session ? null : signedOutLook) ?? null;
  // While a church link is still being looked up, keep the look already on screen.
  const linkPending = !session?.current && !!linkSlug && linkChurch === undefined;
  useEffect(() => { if (!linkPending) setSaved(lookFrom ? pickBranding(lookFrom) : DEFAULT_BRANDING); }, [lookFrom, linkPending, setSaved]);
  const current = session?.current ?? null;
  useEffect(() => { if (current) { rememberChurchLook(current); setLastLook(lastChurchLook()); } }, [current]);
  const signInChurch = linkSlug ? linkChurch ?? null : homeChurch?.active ? homeChurch : null;

  const switchChurch = useCallback(async (id: string) => { api.setCurrentChurch(id); await refresh(); }, [api, refresh]);

  // With a church link, wait for that church before showing a sign-in page, so it never flashes the default look.
  if (session === undefined || (session && linkSlug) || (linkSlug && linkChurch === undefined)) return <Boot onSignOut={() => forgetSignIn(api)} />;
  if (!session) return <SignIn error={loadError} church={signInChurch} badLink={!!linkSlug && linkChurch === null} />;

  const state: AppState = { session, church: session.current, ministries, reloadMinistries, refreshSession: refresh, switchChurch };
  return (
    <AppContext.Provider value={state}>
      <HashRouter>
        {!session.current && !session.isPlatformAdmin ? <ChooseChurch error={loadError} /> : <Shell />}
        <ResetPasswordPrompt />
      </HashRouter>
    </AppContext.Provider>
  );
}

/**
 * Shown while the app checks who is signed in. It says so in words, and if that takes more than a few
 * seconds it offers a way out, so nobody is left looking at a lone logo.
 */
function Boot({ onSignOut }: { onSignOut: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 8000); return () => clearTimeout(t); }, []);
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot-inner">
        <Logo size={48} />
        <p className="muted">Loading…</p>
        {slow && (
          <>
            <p>This is taking longer than usual. Check your internet connection, then try again.</p>
            <div className="row">
              <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
              <button className="btn" onClick={onSignOut}>Sign out</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Drops this browser's saved sign-in without waiting on the server, then starts over. */
function forgetSignIn(api: { forgetLocalSignIn(): void }) {
  api.forgetLocalSignIn();
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.location.reload();
}

/** Signs out and forgets the page they were on, so the next person to sign in starts on their own home page. */
export function signOut(api: { signOut(): Promise<void> }) {
  history.replaceState(null, "", window.location.pathname + window.location.search);
  void api.signOut();
}

function Shell() {
  const api = useApi();
  const { branding } = useBranding();
  const { session, church } = useAppState();
  const role = church ? session.profile.role : "volunteer";
  const staff = !!church && (role === "coordinator" || role === "admin");
  const wide = staff || session.isPlatformAdmin;
  const [menuOpen, setMenuOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setMenuOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);

  const items = [
    ...(staff ? [
      { to: "/home", label: "Home", icon: "home" },
      { to: "/volunteers", label: "Volunteers", icon: "people" },
      { to: "/events", label: "Events & projects", icon: "calendar" },
      { to: "/followups", label: "Follow-ups", icon: "check" },
      { to: "/hours", label: "Service hours", icon: "clock" },
    ] : []),
    ...(church ? [{ to: "/me", label: staff ? "My card" : "My volunteer page", icon: "card" }] : []),
    ...(staff ? [{ to: "/manage", label: "Manage", icon: "settings" }] : []),
    ...(session.isPlatformAdmin ? [{ to: "/churches", label: "All churches", icon: "church" }] : []),
    { to: "/help", label: "Help", icon: "help" },
  ];
  const home = session.isPlatformAdmin ? "/churches" : staff ? "/home" : church ? "/me" : "/churches";


  return (
    <div className={"shell" + (wide ? "" : " shell-simple")}>
      {api.mode === "demo" && (
        <div className="demobar">
          Demo mode: sample data that stays in this browser. Signed in as {session.email}.
          <button className="linkbtn" type="button" onClick={() => { resetDemo(); location.reload(); }}>Reset demo</button>
        </div>
      )}
      <header className="mobilebar">
        <div className="brandrow"><Logo size={32} /><span className="apptitle">{branding.app_title}</span></div>
        {wide ? (
          <button className="iconbtn" type="button" aria-label={menuOpen ? "Close menu" : "Open menu"} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name={menuOpen ? "x" : "menu"} />
          </button>
        ) : (
          <div className="mobileright">
            <NavLink className="iconbtn" to="/help" aria-label="Help" title="Help"><Icon name="help" /></NavLink>
            <button className="iconbtn" type="button" aria-label="Sign out" onClick={() => signOut(api)}><Icon name="logout" /></button>
          </div>
        )}
      </header>
      <aside className={"sidebar" + (menuOpen ? " open" : "")}>
        <div className="brandblock">
          <Logo size={44} />
          <div className="minw0">
            <div className="apptitle">{branding.app_title}</div>
            <div className="orgname">{church ? branding.org_name : "Platform"}</div>
          </div>
        </div>
        <nav aria-label="Main">
          {items.map((n) => <NavLink key={n.to} to={n.to} className="navitem"><Icon name={n.icon} /><span>{n.label}</span></NavLink>)}
        </nav>
        <div className="sidefoot">
          <div className="minw0">
            <div className="useremail">{session.email}</div>
            <div className="userrole">{session.isPlatformAdmin ? "Platform owner" : role === "admin" ? "Church admin" : role === "coordinator" ? "Coordinator" : "Volunteer"}</div>
          </div>
          <button className="iconbtn" type="button" aria-label="Sign out" title="Sign out" onClick={() => signOut(api)}><Icon name="logout" /></button>
        </div>
      </aside>
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
      <main className="content" key={church?.id ?? "none"}>
        {loc.pathname === home && <Welcome email={session.email} role={session.isPlatformAdmin ? "owner" : helpRoleOf(false, !!church, role)} churchId={church?.id ?? null} />}
        <Routes>
          <Route path="/" element={<Navigate to={home} replace />} />
          {church && <Route path="/me" element={<MyPage />} />}
          {staff && <Route path="/home" element={<Dashboard />} />}
          {staff && <Route path="/volunteers" element={<Directory />} />}
          {staff && <Route path="/events" element={<Events />} />}
          {staff && <Route path="/events/:id" element={<EventDetail />} />}
          {staff && <Route path="/followups" element={<Followups />} />}
          {staff && <Route path="/hours" element={<Hours />} />}
          {staff && <Route path="/manage" element={<Manage />} />}
          {session.isPlatformAdmin && <Route path="/churches" element={<Churches />} />}
          <Route path="/help" element={<Help />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <header className="pagehead">
      <div className="minw0">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="pageactions">{children}</div>}
    </header>
  );
}
