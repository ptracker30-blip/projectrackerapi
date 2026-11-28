import type { CellValue, Workbook } from "exceljs";
import type { Backup, Cell, Col, Table } from "./backup.data.js";

/*
 * The Excel workbook: a "Project" sheet first (number, name, firm, cost, dates, when it was made), then one sheet per
 * table. Money is a real number shown as ₹1,23,456 (Indian grouping), dates are real dates (so sorting and filters
 * work), headings are bold and stay in view, and totals are the last row.
 */

// ₹ with Indian grouping: 1,23,45,678
const MONEY = '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"#,##0';
const NUMBER = "#,##0.###";
const DATE = "dd mmm yyyy";

const asDate = (v: Cell) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : v);

function cellOf(col: Col, v: Cell) {
    if (v === null || v === undefined || v === "") return null;
    return col.kind === "date" ? asDate(v) : v;
}

/** A sheet name Excel accepts: at most 31 letters, none of : \ / ? * [ ], and not used twice */
function sheetName(title: string, used: Set<string>) {
    const base = title.replace(/[:\\/?*[\]]/g, " ").slice(0, 31).trim() || "Sheet";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 28)} ${n}`;
    used.add(name.toLowerCase());
    return name;
}

function addTable(wb: Workbook, t: Table, used: Set<string>) {
    const ws = wb.addWorksheet(sheetName(t.title, used), { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = t.columns.map((c) => ({
        header: c.header,
        key: c.key,
        width: c.width,
        style: c.kind === "money" ? { numFmt: MONEY } : c.kind === "number" ? { numFmt: NUMBER } : c.kind === "date" ? { numFmt: DATE } : {},
    }));
    const head = ws.getRow(1);
    head.font = { bold: true };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F1EF" } };
    head.alignment = { vertical: "middle" };

    for (const r of t.rows) ws.addRow(Object.fromEntries(t.columns.map((c) => [c.key, cellOf(c, r[c.key] ?? null)])));
    if (t.rows.length === 0) ws.addRow({ [t.columns[0]!.key]: "Nothing here yet" });
    if (t.total && t.rows.length > 0) {
        const row = ws.addRow(Object.fromEntries(t.columns.map((c) => [c.key, cellOf(c, t.total![c.key] ?? null)])));
        row.font = { bold: true };
        row.border = { top: { style: "thin", color: { argb: "FF999999" } } };
    }
    // Money and numbers line up on the right
    t.columns.forEach((c, i) => {
        if (c.kind === "money" || c.kind === "number") ws.getColumn(i + 1).alignment = { horizontal: "right" };
    });
    if (t.rows.length > 0) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.columns.length } };
}

/** exceljs is an older-style package: depending on the setup its classes sit on `default` or on the module itself */
async function loadExcel() {
    const mod = await import("exceljs");
    return ((mod as unknown as { default?: typeof mod }).default ?? mod) as typeof mod;
}

export async function buildExcel(b: Backup): Promise<Buffer> {
    const ExcelJS = await loadExcel();
    const wb = new ExcelJS.Workbook();
    wb.creator = "projecTracker";
    wb.created = new Date();
    const used = new Set<string>();

    // The first sheet: what this file is
    const info = wb.addWorksheet(sheetName("Project", used));
    info.columns = [
        { key: "k", width: 22 },
        { key: "v", width: 48 },
    ];
    const lines: [string, CellValue][] = [
        ["Project number", b.project.number],
        ["Project", b.project.title],
        ["Firm or client", b.project.firm ?? ""],
        ["Project cost", b.project.cost],
        ["Start", b.project.start ? new Date(`${b.project.start}T00:00:00Z`) : ""],
        ["Finish", b.project.end ? new Date(`${b.project.end}T00:00:00Z`) : ""],
        ["Backup made on", new Date(`${b.madeOn}T00:00:00Z`)],
        ["Made by", b.madeBy],
        ["Sheets", b.tables.map((t) => t.title).join(", ")],
    ];
    for (const [k, v] of lines) info.addRow({ k, v });
    info.getColumn(1).font = { bold: true };
    info.getCell("B4").numFmt = MONEY;
    for (const cell of ["B5", "B6", "B7"]) info.getCell(cell).numFmt = DATE;
    info.getCell("B4").alignment = { horizontal: "left" };

    for (const t of b.tables) addTable(wb, t, used);
    return Buffer.from(await wb.xlsx.writeBuffer());
}