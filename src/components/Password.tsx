import { useState, type FormEvent } from "react";
import { useApi } from "../api";
import { useAppState } from "../App";
import { errText, useToast } from "../lib/hooks";
import { Modal } from "./Modal";

export const MIN_PASSWORD = 8;

/** New password, typed twice. Used for "Set a password", "Change password" and after a reset link. */
function NewPasswordForm({ title, titleId, intro, onCancel, cancelLabel, onDone }: {
  title: string; titleId: string; intro: string; onCancel: () => void; cancelLabel: string; onDone: () => void;
}) {
  const api = useApi();
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pw.length < MIN_PASSWORD) { setWarn(`Use at least ${MIN_PASSWORD} characters.`); return; }
    if (pw !== again) { setWarn("The two passwords don't match. Type the same one in both boxes."); return; }
    setBusy(true); setWarn(null);
    try { await api.setPassword(pw); onDone(); }
    catch (err) { setWarn(errText(err)); setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate>
      <h2 id={titleId}>{title}</h2>
      <p className="muted">{intro}</p>
      <div className="field">
        <label htmlFor={`${titleId}-pw`}>New password</label>
        <input id={`${titleId}-pw`} type={show ? "text" : "password"} autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <small className="muted">At least {MIN_PASSWORD} characters. A short phrase you'll remember works well.</small>
      </div>
      <div className="field">
        <label htmlFor={`${titleId}-again`}>Type it again</label>
        <input id={`${titleId}-again`} type={show ? "text" : "password"} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      </div>
      <label className="showpw"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
      {warn && <p className="warn">{warn}</p>}
      <div className="formfoot">
        <div />
        <div className="right">
          <button className="btn" type="button" onClick={onCancel}>{cancelLabel}</button>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
        </div>
      </div>
    </form>
  );
}

/** "Your sign-in" box: set a password the first time, change it later. */
export function PasswordCard() {
  const { session, refreshSession } = useAppState();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const has = session.hasPassword;
  return (
    <section className="sect" aria-labelledby="signin-title">
      <div className="evhead"><h2 id="signin-title">How you sign in</h2></div>
      <div className="card pad">
        <div className="cardhead">
          <p className="minw0" style={{ margin: 0 }}>
            {has
              ? <>You can sign in with <b>{session.email}</b> and your password, or with an email link.</>
              : <>You sign in with an email link. Set a password if you'd rather type it than check your email each time.</>}
          </p>
          <button className="btn small" type="button" onClick={() => setOpen(true)}>{has ? "Change password" : "Set a password"}</button>
        </div>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} labelledBy="setpw-title">
        <NewPasswordForm title={has ? "Change your password" : "Set a password"} titleId="setpw-title"
          intro={`Next time, sign in with ${session.email} and this password. The email link still works too.`}
          onCancel={() => setOpen(false)} cancelLabel="Cancel"
          onDone={() => { setOpen(false); toast(has ? "Your password is changed" : "Your password is set. Next time, sign in with it."); void refreshSession(); }} />
      </Modal>
    </section>
  );
}

/** After someone opens a "reset your password" email, ask for the new password right away. */
export function ResetPasswordPrompt() {
  const api = useApi();
  const { session, refreshSession } = useAppState();
  const toast = useToast();
  const close = () => { api.skipPasswordReset(); void refreshSession(); };
  return (
    <Modal open={session.resettingPassword} onClose={close} labelledBy="resetpw-title">
      <NewPasswordForm title="Choose a new password" titleId="resetpw-title"
        intro={`You're signed in as ${session.email}. Pick a new password to use from now on.`}
        onCancel={close} cancelLabel="Not now"
        onDone={() => { toast("Your new password is saved"); void refreshSession(); }} />
    </Modal>
  );
}
