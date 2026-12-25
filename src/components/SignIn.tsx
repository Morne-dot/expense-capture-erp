/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useState } from "react";
import { Camera, FileSpreadsheet, Receipt, ScanLine, ShieldCheck } from "lucide-react";

interface Props {
  busy: boolean;
  onLocal: (email: string, name: string) => void;
  onError: (message: string) => void;
}

export default function SignIn({ onLocal, onError }: Props) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");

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
          <li><FileSpreadsheet size={18} /> Excel export from the register</li>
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
          <p className="muted">Data is stored locally on this device.</p>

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
          </form>
        </div>
        <p className="signin-foot">Expense Capture ERP · Works on Windows, web and Android · Copyright Morné Rossouw @ Omni-Tech 2026</p>
      </div>
    </div>
  );
}