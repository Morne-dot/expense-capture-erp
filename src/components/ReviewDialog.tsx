/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, FileText, X } from "lucide-react";
import type { ExpenseAccount, SlipRecord } from "../lib/types";
import { formatMoney, monthLabel, supplierKey, learnAccountFromText, formatDateDDMMYYYY } from "../lib/parse";
import { getFile } from "../lib/idb";
import { predictAccount, learnAccount } from "../lib/learn";

interface Values {
  supplier: string;
  date: string;
  amountCents: number;
  accountNumber: string;
  transactionNumber: string;
  analysis1?: string;
  analysis2?: string;
  analysis3?: string;
  analysis4?: string;
  contraAccount?: string; // petty_cash | credit_card | eft | account number
}

interface Props {
  mode: "review" | "correct";
  record: SlipRecord;
  postedSlips: SlipRecord[];
  accounts: ExpenseAccount[];
  currency: string;
  analysisFieldNames?: { field1: string; field2: string; field3: string; field4: string };
  contraAccounts?: { pettyCash: string; creditCard: string; eft: string };
  onSubmit: (values: Values) => void;
  onLater: () => void;
  onDiscard?: () => void;
  onAttachFile?: (id: string, file: File) => Promise<void>;
}

export default function ReviewDialog({ mode, record, postedSlips, accounts, currency, analysisFieldNames, contraAccounts, onSubmit, onLater, onDiscard, onAttachFile }: Props) {
  const [supplier, setSupplier] = useState(record.supplier || "");
  const [date, setDate] = useState(record.date);
  const [amount, setAmount] = useState((record.amountCents / 100).toFixed(2));
  const [transactionNumber, setTransactionNumber] = useState(record.transactionNumber || "");
  const [accountNumber, setAccountNumber] = useState(record.accountNumber || "");
  const [analysis1, setAnalysis1] = useState(record.analysis1 || "");
  const [analysis2, setAnalysis2] = useState(record.analysis2 || "");
  const [analysis3, setAnalysis3] = useState(record.analysis3 || "");
  const [analysis4, setAnalysis4] = useState(record.analysis4 || "");
  const [contraAccount, setContraAccount] = useState(record.contraAccount || "");

  const autoSuggestedAccount = useMemo(() => {
    if (record.ocrText) {
      // Use ML prediction from learned data.
      const predicted = predictAccount(record.supplier || "", record.ocrText);
      if (predicted) {
        const acc = accounts.find((a) => a.number === predicted);
        if (acc) return acc.number;
      }
      // Fallback: try to match account by number or description parts in OCR text.
      const lower = record.ocrText.toLowerCase();
      for (const acc of accounts) {
        // Check if the account number appears in the OCR text.
        if (acc.number && lower.includes(acc.number.toLowerCase())) return acc.number;
        // Check if a significant part of the account name appears in the OCR text.
        const nameParts = acc.name.toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length >= 4);
        for (const part of nameParts) {
          if (lower.includes(part)) return acc.number;
        }
      }
      // Fallback to shell keyword check.
      const learned = learnAccountFromText(record.ocrText, accounts);
      if (learned) {
        const acc = accounts.find((a) => a.number === learned);
        if (acc) return acc.number;
      }
    }
    return "";
  }, [record.ocrText, record.supplier, accounts]);

  // Auto-fill account number when ML predicts one and user hasn't chosen yet.
  useEffect(() => {
    if (!record.accountNumber && autoSuggestedAccount && !accountNumber) {
      setAccountNumber(autoSuggestedAccount);
    }
  }, [autoSuggestedAccount, record.accountNumber, accountNumber]);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<"image" | "pdf" | "none">("none");
  const [attaching, setAttaching] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const previewKey = mode === "correct" ? `filed:${record.id}` : `original:${record.id}`;

  useEffect(() => {
    let url: string | null = null;
    let active = true;
    (async () => {
      let blob = await getFile(previewKey).catch(() => null);
      const fallbackKey = previewKey.startsWith("original:") ? `filed:${record.id}` : `original:${record.id}`;
      if (!blob) blob = await getFile(fallbackKey).catch(() => null);
      if (!blob || !active) return;
      url = URL.createObjectURL(blob);
      setPreviewUrl(url);
      setPreviewKind(blob.type === "application/pdf" ? "pdf" : "image");
    })();
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [previewKey, record.id, refreshKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onLater();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onLater]);

  const amountCents = useMemo(() => {
    const clean = amount.replace(/\s/g, "").replace(/,/g, ".");
    if (!/^\d+(\.\d{0,2})?$/.test(clean)) return NaN;
    return Math.round(Number(clean) * 100);
  }, [amount]);

  const duplicates = useMemo(() => {
    const key = supplierKey(supplier);
    if (!key || key === "unknown supplier" || !date) return [];
    const txn = transactionNumber.trim();
    const hasAmount = Number.isFinite(amountCents) && amountCents > 0;
    if (!hasAmount && !txn) return [];
    return postedSlips.filter(
      (s) =>
        s.id !== record.id &&
        s.supplierKey === key &&
        ((hasAmount && s.date === date && s.amountCents === amountCents) ||
          (txn && s.transactionNumber === txn)),
    );
  }, [amountCents, date, postedSlips, record.id, supplier, transactionNumber]);

  const selectedAccount = accounts.find((a) => a.number === accountNumber);
  const isCorrect = mode === "correct";

  async function handleAttachChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !onAttachFile) return;
    setAttaching(true);
    try {
      await onAttachFile(record.id, file);
      setRefreshKey((k) => k + 1);
    } finally {
      setAttaching(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!supplier.trim()) {
      setError("Enter the supplier name.");
      return;
    }
    if (!date) {
      setError("Enter the receipt date.");
      return;
    }
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setError("Enter a valid amount greater than zero.");
      return;
    }
    if (!selectedAccount) {
      setError("Choose an expense account from the list.");
      return;
    }
    if (duplicates.length && !agree) {
      setError("Tick the duplicate confirmation before you continue.");
      return;
    }
    // Learn from the user's account selection.
    if (record.ocrText && selectedAccount) {
      learnAccount(supplier.trim(), record.ocrText, selectedAccount.number);
    }
    setError(null);
    onSubmit({ supplier: supplier.trim(), date, amountCents, accountNumber: selectedAccount.number, transactionNumber: transactionNumber.trim(), analysis1: analysis1.trim(), analysis2: analysis2.trim(), analysis3: analysis3.trim(), analysis4: analysis4.trim(), contraAccount });
  }

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onLater(); }}>
      <div className="modal review-modal" role="dialog" aria-modal="true" aria-label={isCorrect ? "Correct line" : "Review slip"} ref={dialogRef}>
        <button className="modal-close icon-btn" onClick={onLater} aria-label="Close"><X size={18} /></button>

        <div className="preview-pane">
          {previewKind === "image" && previewUrl && <img src={previewUrl} alt="Expense slip" />}
          {previewKind === "pdf" && previewUrl && <iframe src={previewUrl} title="Expense slip PDF" />}
          {previewKind === "none" && (
            <div className="preview-empty">
              <FileText size={30} />
              <span>Preview is not available</span>
              {onAttachFile && (
                <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6, alignItems: "center" }}>
                  <span className="muted" style={{ textAlign: "center", fontSize: 13 }}>
                    Attach a photo of the slip for filing.
                  </span>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => fileInputRef.current?.click()} disabled={attaching}>
                    {attaching ? "Attaching…" : "Attach photo"}
                  </button>
                </div>
              )}
            </div>
          )}
          <input ref={fileInputRef} type="file" accept="image/*,application/pdf" className="hidden-input" onChange={(e) => void handleAttachChange(e)} />
          <div className="preview-caption">
            {record.fileName}
            <span>{record.source} · {new Date(record.uploadedAt).toLocaleString()}</span>
          </div>
        </div>

        <form className="review-form" onSubmit={submit}>
          <div>
            <p className="eyebrow">{isCorrect ? "Correct posted line" : "Step 2 · Confirm"}</p>
            <h2>{isCorrect ? "Edit line details" : "Review expense slip"}</h2>
            <p className="muted">OCR filled the fields below. Check them, then pick the expense account. That account is the only thing you must choose. The app learns from your corrections to improve OCR for this supplier next time.</p>
          </div>

          {record.error && (
            <div className="banner banner-warn"><AlertTriangle size={16} /><span>{record.error}</span></div>
          )}

          {record.captureImageResponse && (
            <p className="muted" style={{ margin: 0 }}>Image capture: {record.captureImageResponse === "yes" ? "Yes" : "No"}</p>
          )}

          <div className="field-grid">
            <label className="field span-2">
              <span>Supplier name</span>
              <input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Shell Garage" />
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
              <span>Contra account (credit side)</span>
              <select value={contraAccount} onChange={(e) => setContraAccount(e.target.value)}>
                <option value="">— No contra account —</option>
                <option value="petty_cash">Petty Cash ({contraAccounts?.pettyCash || "Petty Cash"})</option>
                <option value="credit_card">Credit Card ({contraAccounts?.creditCard || "Credit Card"})</option>
                <option value="eft">EFT / Cheque Account ({contraAccounts?.eft || "EFT"})</option>
              </select>
            </label>
            <label className="field span-2">
              <span>{analysisFieldNames?.field1 || "Analysis field 1"}</span>
              <input value={analysis1} onChange={(e) => setAnalysis1(e.target.value)} placeholder="Optional" />
            </label>
            <label className="field span-2">
              <span>{analysisFieldNames?.field2 || "Analysis field 2"}</span>
              <input value={analysis2} onChange={(e) => setAnalysis2(e.target.value)} placeholder="Optional" />
            </label>
            <label className="field span-2">
              <span>{analysisFieldNames?.field3 || "Analysis field 3"}</span>
              <input value={analysis3} onChange={(e) => setAnalysis3(e.target.value)} placeholder="Optional" />
            </label>
            <label className="field span-2">
              <span>{analysisFieldNames?.field4 || "Analysis field 4"}</span>
              <input value={analysis4} onChange={(e) => setAnalysis4(e.target.value)} placeholder="Optional" />
            </label>
            <label className="field span-2">
              <span>
                Expense account
                {autoSuggestedAccount && accountNumber === autoSuggestedAccount && (
                  <em className="auto-pick-hint">*Auto Selected Response - Please Check*</em>
                )}
              </span>
              <select value={accountNumber || autoSuggestedAccount || ""} onChange={(e) => setAccountNumber(e.target.value)}>
                <option value="">— Select an expense account —</option>
                {accounts.filter((a) => a.active || a.number === accountNumber || a.number === autoSuggestedAccount).map((a) => (
                  <option key={a.number} value={a.number}>{a.number} · {a.name}</option>
                ))}
              </select>
            </label>
          </div>

          {duplicates.length > 0 && (
            <div className="dup-box">
              <div className="dup-head"><AlertTriangle size={16} /><strong>Possible duplicate</strong></div>
              <p>
                {duplicates.length === 1 ? "A posted line already uses" : `${duplicates.length} posted lines already use`} the same supplier and date and amount, or the same transaction number:
              </p>
              <ul>
                {duplicates.map((d) => (
                                          <li key={d.id}>{formatDateDDMMYYYY(d.date)} · {d.supplier} · {formatMoney(d.amountCents, currency)} · acct {d.accountNumber} ({monthLabel(d.date.slice(0, 7))})</li>
                ))}
              </ul>
              <label className="check-line">
                <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                <span>This is a different expense. Post it anyway.</span>
              </label>
            </div>
          )}

          {record.ocrText && (
            <details className="ocr-text">
              <summary>Show OCR text</summary>
              <pre>{record.ocrText}</pre>
            </details>
          )}

          {error && <p className="form-error">{error}</p>}

          <div className="modal-actions">
            {onDiscard && (
              <button type="button" className="btn btn-danger-ghost" onClick={onDiscard}>Discard</button>
            )}
            <div className="spacer" />
            <button type="button" className="btn btn-ghost" onClick={onLater}>{isCorrect ? "Cancel" : "Later"}</button>
            <button type="submit" className="btn btn-primary">
              <Check size={17} />
              {isCorrect ? "Save correction" : duplicates.length ? "Post anyway" : "Stamp & post"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
