import { useState } from "react";
import { Camera, Cloud, FileSpreadsheet, LoaderCircle, Receipt, ScanLine, ShieldCheck } from "lucide-react";

interface Props {
  busy: boolean;
  googleConfigured: boolean;
  onGoogle: () => void;
  onLocal: (email: string, name: string) => void;
  onError: (message: string) => void;
}

export default function SignIn({ busy, googleConfigured, onGoogle, onLocal, onError }: Props) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [showLocal, setShowLocal] = useState(false);

  function submitLocal(e: React.FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      onError("Enter a valid email address.");
      return;
    }
    onLocal(cleanEmail, name.trim() || cleanEmail.split("@")[0]);
  }

  return (
    <div className="signin-page">
      <div className="signin-hero">
        <div className="brand brand-light">
          <span className="brand-mark"><Receipt size={24} /></span>
          <div>
            <strong>Expense Capture ERP</strong>
            <small>Scan. Confirm. Post.</small>
          </div>
        </div>
        <h1>From paper slip to ledger line in seconds.</h1>
        <p>Drop a photo or PDF. We read the supplier, date and total, then you pick the expense account. Everything lands in one register.</p>
        <ul className="hero-points">
          <li><ScanLine size={18} /> OCR reads supplier, date and total</li>
          <li><FileSpreadsheet size={18} /> Excel export and Google Sheets sync</li>
          <li><Cloud size={18} /> PDFs filed to Google Drive</li>
          <li><Camera size={18} /> Capture from the phone camera on Android</li>
          <li><ShieldCheck size={18} /> Duplicate detection by file hash and line match</li>
        </ul>
        <div className="hero-art" aria-hidden="true">
          <div className="paper paper-a"><span>TAX INVOICE</span><i /><i /><i /><b>R 248.50</b></div>
          <div className="paper paper-b"><span>PROCESSED</span><i /><i /><b>Posted</b></div>
        </div>
      </div>

      <div className="signin-panel">
        <div className="signin-card">
          <h2>Sign in</h2>
          <p className="muted">Use your Google account to connect Drive and Sheets, or work offline on this device.</p>

          <button
            className="btn btn-google btn-block"
            onClick={onGoogle}
            disabled={busy}
            title={googleConfigured ? "Sign in with Google" : "Google client ID not configured"}
          >
            {busy ? <LoaderCircle size={18} className="spin" /> : (
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.4 5.4 2.4 13.3l7.8 6c1.9-5.6 7.1-9.8 13.8-9.8z" />
                <path fill="#4285F4" d="M46.5 24.5c0-1.7-.2-3.3-.5-4.9H24v9.2h12.7c-.6 2.9-2.2 5.4-4.6 7.1l7.5 5.8c4.4-4.1 6.9-10 6.9-17.2z" />
                <path fill="#FBBC05" d="M10.2 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.4 10.7l7.8-6z" />
                <path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2 1.4-4.6 2.2-7.7 2.2-6.7 0-12-4.2-13.9-9.8l-7.8 6C6.4 42.6 14.6 48 24 48z" />
              </svg>
            )}
            Continue with Google
          </button>
          {!googleConfigured && (
            <p className="hint">
              Google sign-in is not configured in this build. Add <code>VITE_GOOGLE_CLIENT_ID</code> to enable Drive and Sheets.
            </p>
          )}

          <div className="divider"><span>or</span></div>

          {!showLocal ? (
            <button className="btn btn-ghost btn-block" onClick={() => setShowLocal(true)}>
              Continue in local mode
            </button>
          ) : (
            <form onSubmit={submitLocal} className="local-form">
              <label className="field">
                <span>Work email</span>
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="you@company.com" autoFocus required />
              </label>
              <label className="field">
                <span>Display name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </label>
              <button className="btn btn-primary btn-block" type="submit">Start local session</button>
              <p className="hint">Local mode keeps slips in this browser. Sign in with Google later to sync.</p>
            </form>
          )}
        </div>
        <p className="signin-foot">Expense Capture ERP · Works on Windows, web and Android</p>
      </div>
    </div>
  );
}
