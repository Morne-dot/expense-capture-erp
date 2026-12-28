/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useMemo, useState } from "react";
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FilterX,
  FolderOpen,
  Pencil,
  X,
} from "lucide-react";
import type { AppSettings, SlipRecord } from "../lib/types";
import { formatMoney, monthLabel, formatDateDDMMYYYY } from "../lib/parse";
import { exportRegisterToXlsx } from "../lib/excel";
import type { ExcelExportResult } from "../lib/excel";
import { getFile } from "../lib/idb";

interface Props {
  slips: SlipRecord[];
  settings: AppSettings;
  onCorrect: (id: string) => void;
  onNotify: (message: string, kind?: "info" | "success" | "error" | "warning") => void;
}

export default function Register({ slips, settings, onCorrect, onNotify }: Props) {
  const [month, setMonth] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [account, setAccount] = useState("all");
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<ExcelExportResult | null>(null);

  const months = useMemo(
    () => Array.from(new Set(slips.map((s) => s.date.slice(0, 7)))).sort().reverse(),
    [slips],
  );
  const suppliers = useMemo(
    () => Array.from(new Set(slips.map((s) => s.supplier))).sort((a, b) => a.localeCompare(b)),
    [slips],
  );
  const accountNumbers = useMemo(
    () => Array.from(new Set(slips.map((s) => s.accountNumber))).sort(),
    [slips],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return slips
      .filter((s) => {
        if (month !== "all" && s.date.slice(0, 7) !== month) return false;
        if (supplier !== "all" && s.supplier !== supplier) return false;
        if (account !== "all" && s.accountNumber !== account) return false;
        if (q) {
          const haystack = [
            s.supplier, s.accountNumber, s.accountName, s.date, s.date.slice(0, 7),
            s.transactionNumber, s.analysis1, s.analysis2, s.analysis3, s.analysis4,
            s.contraAccount, s.contraAccountName, s.filedFileName, s.fileHash,
          ].filter(Boolean).join(" ").toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.date === b.date ? (b.postedAt ?? "").localeCompare(a.postedAt ?? "") : b.date.localeCompare(a.date)));
  }, [account, month, search, slips, supplier]);

  const totalCents = useMemo(() => filtered.reduce((sum, s) => sum + s.amountCents, 0), [filtered]);
  const filtersActive = month !== "all" || supplier !== "all" || account !== "all";

  async function exportXlsx() {
    if (!filtered.length) {
      onNotify("No lines to export with these filters.", "warning");
      return;
    }
    setExporting(true);
    try {
      const result = await exportRegisterToXlsx(filtered, settings.currency, settings.accounts);
      if (result.channel === "web") {
        onNotify(`Excel file exported with ${filtered.length} line${filtered.length === 1 ? "" : "s"}.`, "success");
      } else {
        onNotify(`Excel file saved with ${filtered.length} line${filtered.length === 1 ? "" : "s"}.`, "success");
        setExportResult(result);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Excel export failed.", "error");
    } finally {
      setExporting(false);
    }
  }

  async function openExported() {
    if (!exportResult) return;
    if (exportResult.channel === "android") {
      try {
        const raw = window.ErpAndroid?.openExcel(exportResult.fileName) ?? "";
        const res = JSON.parse(raw) as { ok?: boolean; error?: string };
        if (!res.ok) onNotify(res.error || "Could not open the Excel file.", "error");
      } catch (err) {
        onNotify(err instanceof Error ? err.message : "Could not open the Excel file.", "error");
      }
      return;
    }
    if (exportResult.channel === "desktop" && exportResult.path) {
      const res = await window.erpDesktop?.openExport(exportResult.path);
      if (res && !res.ok) onNotify(res.error || "Could not open the Excel file.", "error");
    }
  }

  function showExportedFolder() {
    if (exportResult?.path) void window.erpDesktop?.showExport(exportResult.path);
  }

  async function openPdf(slip: SlipRecord, download = false) {
    try {
      const blob = (await getFile(`filed:${slip.id}`)) ?? (await getFile(`original:${slip.id}`));
      if (!blob) {
        if (slip.captureImageResponse === "no") {
          throw new Error("No image was captured for this slip. Edit the line to attach one.");
        }
        throw new Error("The PDF copy is not stored on this device.");
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      if (download) {
        a.download = slip.filedFileName ?? `${slip.date}_${slip.supplier}.pdf`;
      } else {
        a.target = "_blank";
        a.rel = "noopener";
      }
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not open the PDF.", "error");
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Step 3 · Ledger</p>
          <h1>Expense Register</h1>
          <p className="muted">Every posted slip. Filter by month, supplier or expense account number. Open or download the stamped PDF for each line.</p>
        </div>
        <div className="head-actions">
          <button className="btn btn-primary" onClick={() => void exportXlsx()} disabled={exporting}>
            <Download size={17} /> Export Excel
          </button>
        </div>
      </header>

      <div className="stat-row">
        <div className="stat-card">
          <span className="stat-icon green"><FileSpreadsheet size={18} /></span>
          <div><strong>{formatMoney(totalCents, settings.currency)}</strong><small>Shown in filter</small></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon teal"><FileText size={18} /></span>
          <div><strong>{filtered.length}</strong><small>Lines in filter</small></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon amber"><FileSpreadsheet size={18} /></span>
          <div><strong>{slips.length}</strong><small>Posted lines in total</small></div>
        </div>
      </div>

      <section className="card">
        <div className="filter-bar">
          <label className="field grow">
            <span>Search</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search supplier, account, date, month, analysis fields…" />
          </label>
          <label className="field">
            <span>Month</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)}>
              <option value="all">All months</option>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Supplier</span>
            <select value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="all">All suppliers</option>
              {suppliers.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Expense account</span>
            <select value={account} onChange={(e) => setAccount(e.target.value)}>
              <option value="all">All accounts</option>
              {accountNumbers.map((num) => {
                const a = settings.accounts.find((x) => x.number === num);
                return <option key={num} value={num}>{num} · {a?.name ?? "Removed account"}</option>;
              })}
            </select>
          </label>
          {filtersActive && (
            <button
              className="btn btn-ghost btn-sm filter-clear"
              onClick={() => {
                setMonth("all");
                setSupplier("all");
                setAccount("all");
              }}
            >
              <FilterX size={15} /> Clear
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <span><FileSpreadsheet size={26} /></span>
            <h3>{slips.length === 0 ? "No posted lines yet" : "No lines match these filters"}</h3>
            <p>{slips.length === 0 ? "Capture a slip in the inbox and choose an expense account. It appears here at once." : "Change or clear the filters to see more lines."}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="register-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Supplier</th>
                  <th>Expense account</th>
                  <th className="num">Amount</th>
                  <th>TXN</th>
                  <th>Contra</th>
                  <th>Source</th>
                  <th>Filed PDF</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="date-cell">{formatDateDDMMYYYY(s.date)}</span>
                      <small className="sub">{monthLabel(s.date.slice(0, 7))}</small>
                    </td>
                    <td>
                      <strong>{s.supplier}</strong>
                      <small className="sub">{s.fileName}</small>
                    </td>
                    <td>
                      <span className="acct-num">{s.accountNumber}</span>
                      <small className="sub">{settings.accounts.find((a) => a.number === s.accountNumber)?.name ?? s.accountName}</small>
                    </td>
                    <td className="num"><strong>{formatMoney(s.amountCents, settings.currency)}</strong></td>
                    <td><small className="sub">{s.transactionNumber || "—"}</small></td>
                    <td><small className="sub">{s.contraAccountName || s.contraAccount || "—"}</small></td>
                    <td><span className={`tag tag-${s.source}`}>{s.source}</span></td>
                    <td>
                      <div className="pdf-links">
                        <button className="link-btn" onClick={() => void openPdf(s)}><FileText size={14} /> View</button>
                        <button className="link-btn" onClick={() => void openPdf(s, true)} title="Download filed PDF"><Download size={14} /></button>
                      </div>
                    </td>
                    <td>
                      <button className="icon-btn" title="Correct line" onClick={() => onCorrect(s.id)}><Pencil size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="foot-note">
        Working locally. Data is stored on this device. · Copyright Morné Rossouw @ Omni-Tech 2026
      </p>

      {exportResult && (
        <div className="modal-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setExportResult(null); }}>
          <div className="modal export-modal" role="dialog" aria-modal="true" aria-label="Excel file saved">
            <button className="modal-close icon-btn" onClick={() => setExportResult(null)} aria-label="Close"><X size={18} /></button>
            <div className="export-body">
              <p className="eyebrow">Export complete</p>
              <h2>Excel file saved</h2>
              <p className="muted">The file <strong>{exportResult.fileName}</strong> is saved in:</p>
              <p className="export-path">{exportResult.location}</p>
              <div className="modal-actions">
                {exportResult.channel === "desktop" && (
                  <button type="button" className="btn btn-ghost" onClick={showExportedFolder}>
                    <FolderOpen size={16} /> Show folder
                  </button>
                )}
                <button type="button" className="btn btn-primary" onClick={() => void openExported()}>
                  <ExternalLink size={16} />
                  {exportResult.channel === "android" ? "Open in Excel app" : "Open in Excel"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
