import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  CloudUpload,
  Download,
  FileSpreadsheet,
  FileText,
  FilterX,
  Pencil,
  RefreshCw,
} from "lucide-react";
import type { AppSettings, SlipRecord } from "../lib/types";
import { formatMoney, monthLabel } from "../lib/parse";
import { exportRegisterToXlsx } from "../lib/excel";
import { getFile } from "../lib/idb";
import { driveFileLink } from "../lib/google";

interface Props {
  slips: SlipRecord[];
  settings: AppSettings;
  googleConnected: boolean;
  sheetId?: string;
  onCorrect: (id: string) => void;
  onSync: () => void;
  onNotify: (message: string, kind?: "info" | "success" | "error" | "warning") => void;
}

export default function Register({ slips, settings, googleConnected, sheetId, onCorrect, onSync, onNotify }: Props) {
  const [month, setMonth] = useState("all");
  const [supplier, setSupplier] = useState("all");
  const [account, setAccount] = useState("all");
  const [exporting, setExporting] = useState(false);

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
    return slips
      .filter((s) => {
        if (month !== "all" && s.date.slice(0, 7) !== month) return false;
        if (supplier !== "all" && s.supplier !== supplier) return false;
        if (account !== "all" && s.accountNumber !== account) return false;
        return true;
      })
      .sort((a, b) => (a.date === b.date ? (b.postedAt ?? "").localeCompare(a.postedAt ?? "") : b.date.localeCompare(a.date)));
  }, [account, month, slips, supplier]);

  const totalCents = useMemo(() => filtered.reduce((sum, s) => sum + s.amountCents, 0), [filtered]);
  const filtersActive = month !== "all" || supplier !== "all" || account !== "all";

  async function exportXlsx() {
    if (!filtered.length) {
      onNotify("No lines to export with these filters.", "warning");
      return;
    }
    setExporting(true);
    try {
      await exportRegisterToXlsx(filtered, settings.currency, settings.accounts);
      onNotify(`Excel file exported with ${filtered.length} line${filtered.length === 1 ? "" : "s"}.`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Excel export failed.", "error");
    } finally {
      setExporting(false);
    }
  }

  async function openPdf(slip: SlipRecord, download = false) {
    try {
      const blob = (await getFile(`filed:${slip.id}`)) ?? (await getFile(`original:${slip.id}`));
      if (!blob) throw new Error("The PDF copy is not stored on this device. Use the Google Drive link if available.");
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

  const sheetUrl = sheetId ? `https://docs.google.com/spreadsheets/d/${sheetId}` : null;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Step 3 · Ledger</p>
          <h1>Expense Register</h1>
          <p className="muted">Every posted slip. Filter by month, supplier or expense account number. Open or download the stamped PDF for each line.</p>
        </div>
        <div className="head-actions">
          {googleConnected && (
            <button className="btn btn-ghost" onClick={onSync} title="Push local lines to Google Sheets and Drive">
              <RefreshCw size={16} /> Sync Google
            </button>
          )}
          {sheetUrl && (
            <a className="btn btn-ghost" href={sheetUrl} target="_blank" rel="noopener noreferrer">
              <CloudUpload size={16} /> Open Google Sheet
            </a>
          )}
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
                  <th>Source</th>
                  <th>Filed PDF</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <span className="date-cell">{s.date}</span>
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
                    <td><span className={`tag tag-${s.source}`}>{s.source}</span></td>
                    <td>
                      <div className="pdf-links">
                        <button className="link-btn" onClick={() => void openPdf(s)}><FileText size={14} /> View</button>
                        <button className="link-btn" onClick={() => void openPdf(s, true)} title="Download filed PDF"><Download size={14} /></button>
                        {s.driveFileId && (
                          <a className="link-btn" href={driveFileLink(s.driveFileId)} target="_blank" rel="noopener noreferrer" title="Open in Google Drive">
                            <ArrowUpRight size={14} />
                          </a>
                        )}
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
        {googleConnected
          ? "Google is connected. Posted lines are pushed to the shared Google Sheet and stamped PDFs go to your Google Drive folder."
          : "Working locally. Connect Google in Settings to share this register and the PDFs across Windows and Android."}
      </p>
    </div>
  );
}
