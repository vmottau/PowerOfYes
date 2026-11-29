import { useState, type FormEvent } from "react";
import { useApi, type Church } from "../api";
import { isEmail } from "../lib/format";
import { Logo, useBranding } from "../lib/branding";

/** Remembers on this device whether they last chose the password or the email link. */
const HOW_KEY = "signin-how";

export function SignIn({ error, church, badLink }: { error: string | null; church: Church | null; badLink?: boolean }) {
  const api = useApi();
  const { branding } = useBranding();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  // "link": email me a sign-in link. "password": email and password. "forgot": email me a reset link.
  const [how, setHow] = useState<"link" | "password" | "forgot">(() => { try { return localStorage.getItem(HOW_KEY) === "password" ? "password" : "link"; } catch { return "link"; } });
  const [sent, setSent] = useState<null | "link" | "reset">(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(error);

  function choose(next: "link" | "password" | "forgot") {
    setHow(next); setMsg(null);
    if (next !== "forgot") { try { localStorage.setItem(HOW_KEY, next); } catch { /* private mode */ } }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const em = email.trim();
    if (!isEmail(em)) { setMsg("Enter your full email address, like name@example.com."); return; }
    if (how === "password" && !password) { setMsg("Type your password, or use the email link instead."); return; }
    setBusy(true); setMsg(null);
    try {
      if (how === "password") { await api.signInWithPassword(em, password); return; }
      if (how === "forgot") { await api.sendPasswordReset(em); if (api.mode === "supabase") setSent("reset"); return; }
      await api.sendSignInLink(em);
      if (api.mode === "supabase") setSent("link");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Something went wrong. Try again in a minute.");
    } finally { setBusy(false); }
  }

  const submitLabel = busy ? (how === "password" ? "Signing in…" : "Sending…")
    : how === "password" ? "Sign in"
    : how === "forgot" ? (api.mode === "demo" ? "Reset my password (demo)" : "Email me a reset link")
    : api.mode === "demo" ? "Sign in (demo)" : "Email me a sign-in link";

  return (
    <div className="signin">
      <section className="signin-hero">
        {church && <div className="brandrow"><Logo size={48} /><span className="orgname">{branding.org_name}</span></div>}
        <h1>{branding.app_title}</h1>
        <p className="tagline">{branding.tagline}</p>
        <ul className="signin-points">
          <li>Tell us where you'd like to help</li>
          <li>See where you're scheduled</li>
          <li>Hear from a coordinator when something fits</li>
        </ul>
        {!church && <p className="signin-note">Volunteering at a church? Open the sign-up link your church shared with you.</p>}
      </section>
      <section className="signin-panel">
        <div className="signin-card">
          {sent ? (
            <div className="sent" role="status">
              <h2>Check your email</h2>
              {sent === "reset"
                ? <p>If <b>{email.trim()}</b> has an account, we sent it a link to reset your password. Open it on this device, then choose a new password. The link works once and expires in an hour.</p>
                : <p>We sent a sign-in link to <b>{email.trim()}</b>. Open it on this device to continue. The link works once and expires in an hour.</p>}
              <button className="linkbtn" type="button" onClick={() => { setSent(null); choose(sent === "reset" ? "password" : "link"); }}>{sent === "reset" ? "Back to sign in" : "Use a different email"}</button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <h2>{church ? `Volunteer at ${church.org_name}` : "Volunteer sign-up and sign-in"}</h2>
              {badLink && <p className="warn">That church link isn't valid. Ask your church for its current sign-up link.</p>}
              {church && !church.active && <p className="warn">{church.org_name} isn't taking sign-ups right now.</p>}
              {how !== "forgot" && (
                <div className="signin-tabs" role="group" aria-label="How to sign in">
                  <button type="button" aria-pressed={how === "link"} onClick={() => choose("link")}>Email me a link</button>
                  <button type="button" aria-pressed={how === "password"} onClick={() => choose("password")}>Use my password</button>
                </div>
              )}
              <p className="muted">{how === "link"
                ? "New or returning, enter your email. We'll send you a link to sign in. New volunteers start here."
                : how === "password"
                ? "Set a password on your page after you first sign in with an email link. Then use it here."
                : "Forgot your password? Enter your email and we'll send you a link to choose a new one."}</p>
              <div className="field">
                <label htmlFor="signin-email">Email</label>
                <input id="signin-email" type="email" autoComplete={how === "password" ? "username" : "email"} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
              </div>
              {how === "password" && (
                <>
                  <div className="field">
                    <label htmlFor="signin-password">Password</label>
                    <input id="signin-password" type={showPw ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  <label className="showpw"><input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} /> Show password</label>
                </>
              )}
              {msg && <p className="warn">{msg}</p>}
              <button className="btn primary wide big" type="submit" disabled={busy}>{submitLabel}</button>
              {how === "password" && (
                <div className="signin-links">
                  <button className="linkbtn" type="button" onClick={() => choose("forgot")}>Forgot password?</button>
                  <button className="linkbtn" type="button" onClick={() => choose("link")}>Email me a link instead</button>
                </div>
              )}
              {how === "forgot" && <button className="linkbtn" type="button" onClick={() => choose("password")}>Back to sign in</button>}
              {api.mode === "demo" && (
                <div className="demo-hint">
                  <p><b>Demo mode.</b> Pick a role to try. New volunteers join through a church link: <a href="#/c/st-example" onClick={() => setTimeout(() => location.reload())}>St. Example</a> or <a href="#/c/grace" onClick={() => setTimeout(() => location.reload())}>Grace</a>.</p>
                  <div className="demo-buttons">
                    <button type="button" className="btn small" onClick={() => setEmail("volunteer@example.org")}>Volunteer</button>
                    <button type="button" className="btn small" onClick={() => setEmail("coordinator@example.org")}>Coordinator</button>
                    <button type="button" className="btn small" onClick={() => setEmail("admin@example.org")}>Church admin</button>
                    <button type="button" className="btn small" onClick={() => setEmail("owner@example.org")}>Platform owner</button>
                  </div>
                </div>
              )}
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
