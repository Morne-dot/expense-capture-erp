import writeXlsxFile from "write-excel-file";
import type { Cell } from "write-excel-file";
import type { SlipRecord } from "./types";
import { formatMoney } from "./parse";

const HEADER = [
  "Date", "Month", "Supplier", "Account Number", "Account Name", "Amount", "Amount (Cents)",
  "Currency", "Source", "Filed PDF", "File Hash", "Processed On", "Posted At", "Posted By",
];

const WIDTHS = [12, 9, 24, 10, 28, 14, 12, 9, 10, 40, 20, 13, 22, 24].map((width) => ({ width }));

export function registerRows(slips: SlipRecord[], currency: string, accounts: { number: string; name: string }[]) {
  const header: Cell[] = HEADER.map((label) => ({ value: label, type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }));
  const rows: Cell[][] = [header];
  for (const s of slips) {
    const account = accounts.find((a) => a.number === s.accountNumber);
    rows.push([
      { value: s.date, type: String },
      { value: s.date.slice(0, 7), type: String },
      { value: s.supplier, type: String },
      { value: s.accountNumber, type: String },
      { value: account?.name ?? s.accountName, type: String },
      { value: formatMoney(s.amountCents, currency), type: String },
      { value: s.amountCents / 100, type: Number },
      { value: currency, type: String },
      { value: s.source, type: String },
      { value: s.filedFileName ?? "", type: String },
      { value: s.fileHash, type: String },
      { value: s.processedOn ?? "", type: String },
      { value: s.postedAt ?? "", type: String },
      { value: s.postedBy ?? "", type: String },
    ]);
  }
  rows.push([
    { value: "TOTAL", type: String, fontWeight: "bold" },
    null, null, null, null,
    { value: formatMoney(slips.reduce((sum, s) => sum + s.amountCents, 0), currency), type: String, fontWeight: "bold" },
    { value: slips.reduce((sum, s) => sum + s.amountCents, 0) / 100, type: Number, fontWeight: "bold" },
  ]);
  return rows;
}

export async function exportRegisterToXlsx(slips: SlipRecord[], currency: string, accounts: { number: string; name: string }[]) {
  const rows = registerRows(slips, currency, accounts);
  await writeXlsxFile(rows, {
    fileName: `expense-register-${new Date().toISOString().slice(0, 10)}.xlsx`,
    sheet: "Register",
    columns: WIDTHS,
  });
}
