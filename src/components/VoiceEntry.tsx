/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useEffect, useState } from "react";
import { Check, Mic, MicOff, X } from "lucide-react";
import type { ExpenseAccount } from "../lib/types";
import { parseVoiceCommand } from "../lib/voiceParse";
import { isSpeechSupported, listenLocal, listenOnce, requestMicPermission } from "../lib/speech";
import { formatMoney } from "../lib/parse";

interface Values {
  supplier: string;
  date: string;
  amountCents: number;
  accountNumber: string;
  transactionNumber: string;
  contraAccount: string;
  analysis: { analysis1?: string; analysis2?: string; analysis3?: string; analysis4?: string };
}

interface Props {
  accounts: ExpenseAccount[];
  currency: string;
  analysisFieldNames?: { field1: string; field2: string; field3: string; field4: string };
  contraAccounts?: { pettyCash: string; creditCard: string; eft: string };
  onSubmit: (values: Values) => void;
  onClose: () => void;
  onNotify: (message: string, kind?: "info" | "success" | "error" | "warning") => void;
}

export default function VoiceEntry({ accounts, currency, analysisFieldNames, contraAccounts, onSubmit, onClose, onNotify }: Props) {
  const [transcript, setTranscript] = useState("");
  const [listening, setListening] = useState(false);
  const [supplier, setSupplier] = useState("");
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const [transactionNumber, setTransactionNumber] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [contraAccount, setContraAccount] = useState("");
  const [analysis1, setAnalysis1] = useState("");
  const [analysis2, setAnalysis2] = useState("");
  const [analysis3, setAnalysis3] = useState("");
  const [analysis4, setAnalysis4] = useState("");

  useEffect(() => {
    if (!transcript.trim()) return;
    const cmd = parseVoiceCommand(transcript, accounts);
    // Only auto-fill fields that are currently empty to avoid clobbering edits.
    if (!supplier && cmd.supplier) setSupplier(cmd.supplier);
    if (!date && cmd.date) setDate(cmd.date);
    if (!amount && cmd.amountCents) setAmount((cmd.amountCents / 100).toFixed(2));
    if (!transactionNumber && cmd.transactionNumber) setTransactionNumber(cmd.transactionNumber);
    if (!accountNumber && cmd.accountNumber) setAccountNumber(cmd.accountNumber);
    if (!contraAccount && cmd.contraAccount) setContraAccount(cmd.contraAccount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcript]);

  async function startListening() {
    const permissionGranted = await requestMicPermission();
    if (!permissionGranted) {
      onNotify("Microphone permission not granted. Type your sentence instead.", "error");
      return;
    }
    setListening(true);
    try {
      // Tier 1: online speech recognition when supported. Tier 2: bundled offline Whisper model.
      const text = isSpeechSupported() ? await listenOnce() : await listenLocal();
      if (text) setTranscript(text);
      else onNotify("No speech detected. Try again or type the sentence.", "warning");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Listening failed.", "error");
    } finally {
      setListening(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supplier.trim()) {
      onNotify("Enter the supplier name.", "error");
      return;
    }
    const cents = Math.round(Number(amount.replace(/\\s/g, "").replace(",", ".")) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      onNotify("Enter a valid amount.", "error");
      return;
    }
    if (!accountNumber) {
      onNotify("Choose an expense account.", "error");
      return;
    }
    onSubmit({
      supplier: supplier.trim(),
      date: date || new Date().toISOString().slice(0, 10),
      amountCents: cents,
      accountNumber,
      transactionNumber: transactionNumber.trim(),
      contraAccount,
      analysis: { analysis1, analysis2, analysis3, analysis4 },
    });
  }

  const cmd = transcript.trim() ? parseVoiceCommand(transcript, accounts) : null;

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal review-modal" role="dialog" aria-modal="true" aria-label="Voice entry">
        <button className="modal-close icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <form className="review-form" onSubmit={submit}>
          <div>
            <p className="eyebrow">Voice control</p>
            <h2>Add a slip by voice</h2>
            <p className="muted">
              Say something like: "Add a slip from Spar for today's date for amount of R121.00 on transaction number 12345 allocated to 5000 account."
            </p>
          </div>

          <div className="field-grid">
            <label className="field span-2">
              <span>Spoken sentence</span>
              <div style={{ display: "flex", gap: "8px" }}>
                <textarea
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Press the mic and speak, or type the sentence here."
                  rows={2}
                  style={{ flex: 1 }}
                />
                <button type="button" className="btn btn-primary" onClick={() => void startListening()} disabled={listening}>
                  {listening ? <MicOff size={17} /> : <Mic size={17} />}
                  {listening ? "Listening…" : "Mic"}
                </button>
              </div>
            </label>
          </div>

          {cmd && cmd.missing.length > 0 && (
            <div className="banner banner-warn">
              <span>Missing: {cmd.missing.join(", ")}. Please add them below.</span>
            </div>
          )}

          <div className="field-grid">
            <label className="field span-2">
              <span>Supplier name</span>
              <input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Spar" />
            </label>
            <label className="field">
              <span>Receipt date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span>Amount ({currency})</span>
              <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" />
            </label>
            <label className="field span-2">
              <span>Transaction number</span>
              <input value={transactionNumber} onChange={(e) => setTransactionNumber(e.target.value)} placeholder="TXN number from the slip" />
            </label>
            <label className="field span-2">
              <span>Expense account</span>
              <select value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)}>
                <option value="">— Select an expense account —</option>
                {accounts.filter((a) => a.active).map((a) => (
                  <option key={a.number} value={a.number}>{a.number} · {a.name}</option>
                ))}
              </select>
            </label>
            <label className="field span-2">
              <span>Contra account (journal)</span>
              <select value={contraAccount} onChange={(e) => setContraAccount(e.target.value)}>
                <option value="">— None —</option>
                <option value="petty_cash">{contraAccounts?.pettyCash || "Petty Cash"}</option>
                <option value="credit_card">{contraAccounts?.creditCard || "Credit Card"}</option>
                <option value="eft">{contraAccounts?.eft || "EFT / Cheque Account"}</option>
                {accounts.filter((a) => a.active).map((a) => (
                  <option key={a.number} value={a.number}>{a.number} · {a.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{analysisFieldNames?.field1 || "Analysis 1"}</span>
              <input value={analysis1} onChange={(e) => setAnalysis1(e.target.value)} />
            </label>
            <label className="field">
              <span>{analysisFieldNames?.field2 || "Analysis 2"}</span>
              <input value={analysis2} onChange={(e) => setAnalysis2(e.target.value)} />
            </label>
            <label className="field">
              <span>{analysisFieldNames?.field3 || "Analysis 3"}</span>
              <input value={analysis3} onChange={(e) => setAnalysis3(e.target.value)} />
            </label>
            <label className="field">
              <span>{analysisFieldNames?.field4 || "Analysis 4"}</span>
              <input value={analysis4} onChange={(e) => setAnalysis4(e.target.value)} />
            </label>
          </div>

          {amount && Number(amount) > 0 && (
            <p className="muted">Parsed amount: {formatMoney(Math.round(Number(amount) * 100), currency)}</p>
          )}

          <div className="modal-actions">
            <div className="spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary">
              <Check size={17} /> Create slip
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}