import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Backup, Cell, Col, Table } from "./backup.data.js";

/*
 * The PDF report: a cover (number, name, firm, cost, dates), then each table drawn as a simple grid, A4 landscape.
 * Headings repeat on every page a table runs onto; long text wraps inside its cell. Amounts are full figures with ₹
 * (₹1,23,456) using the Poppins font kept in backend/assets/fonts; without it, "Rs." in the built-in font.
 */

const FONT_DIRS = [
    path.join(process.cwd(), "assets", "fonts"),
    fileURLToPath(new URL("../../../assets/fonts/", import.meta.url)), // next to src/ or dist/
];
const fontDir = FONT_DIRS.find((d) => existsSync(path.join(d, "Poppins-Regular.ttf")));
const REG = fontDir ? path.join(fontDir, "Poppins-Regular.ttf") : "Helvetica";
const BOLD = fontDir ? path.join(fontDir, "Poppins-Bold.ttf") : "Helvetica-Bold";
const RUPEE = fontDir ? "₹" : "Rs. ";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const nf = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const money = (v: number) => `${v < 0 ? "−" : ""}${RUPEE}${inr.format(Math.round(Math.abs(v)))}`;
const date = (ymd: string) => {
    const d = new Date(`${ymd}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

function text(col: Col, v: Cell): string {
    if (v === null || v === undefined || v === "") return "";
    if (col.kind === "money" && typeof v === "number") return money(v);
    if (col.kind === "number" && typeof v === "number") return nf.format(v);
    if (col.kind === "date" && typeof v === "string") return date(v);
    return String(v);
}

const INK = "#111111";
const MUTED = "#666666";
const LINE = "#DDDDDA";
const HEAD_BG = "#F1F1EF";
const YELLOW = "#FFD25B";

/** pdfkit, whichever way the installed version exports it (default, or the module itself) */
async function loadPdfKit(): Promise<new (o: Record<string, unknown>) => PDFKit.PDFDocument> {
    const mod = (await import("pdfkit")) as unknown as { default?: unknown };
    return (mod.default ?? mod) as new (o: Record<string, unknown>) => PDFKit.PDFDocument;
}

export async function buildPdf(b: Backup): Promise<Buffer> {
    const PDFDocument = await loadPdfKit();
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, bufferPages: true, info: { Title: `${b.project.number} ${b.project.title} report`, Author: "projecTracker" } });
        const chunks: Buffer[] = [];
        doc.on("data", (c: Buffer) => chunks.push(c));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);

        const left = doc.page.margins.left;
        const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const bottom = () => doc.page.height - doc.page.margins.bottom - 18; // room for the page number

        /* ---- cover ---- */
        doc.rect(0, 0, doc.page.width, 150).fill(YELLOW);
        doc.fillColor(INK).font(BOLD).fontSize(30).text(b.project.title, left, 52, { width });
        doc.font(REG).fontSize(13).fillColor("#3C2D0A").text(`${b.project.number}${b.project.firm ? `  ·  ${b.project.firm}` : ""}`, left, 100, { width });
        let y = 180;
        const facts: [string, string][] = [
            ["Project cost", b.project.cost !== null ? money(b.project.cost) : "Not set"],
            ["Dates", b.project.start && b.project.end ? `${date(b.project.start)} to ${date(b.project.end)}` : "Not set"],
            ["Backup made on", date(b.madeOn)],
            ["Made by", b.madeBy],
            ["Inside", b.tables.map((t) => t.title).join(", ") || "Nothing chosen"],
        ];
        for (const [k, v] of facts) {
            doc.font(REG).fontSize(10).fillColor(MUTED).text(k, left, y);
            doc.font(BOLD).fontSize(12).fillColor(INK).text(v, left + 140, y - 1, { width: width - 140 });
            y = doc.y + 10;
        }

        /* ---- tables ---- */
        for (const t of b.tables) drawTable(t);

        /* ---- page numbers ---- */
        const range = doc.bufferedPageRange();
        for (let i = range.start; i < range.start + range.count; i++) {
            doc.switchToPage(i);
            doc.font(REG).fontSize(8).fillColor(MUTED).text(`${b.project.number} ${b.project.title}  ·  page ${i + 1} of ${range.count}`, left, doc.page.height - doc.page.margins.bottom - 10, { width, align: "right", lineBreak: false });
        }
        doc.end();

        function drawTable(t: Table) {
            doc.addPage();
            doc.font(BOLD).fontSize(16).fillColor(INK).text(t.title, left, doc.page.margins.top);
            if (t.note) doc.font(REG).fontSize(9).fillColor(MUTED).text(t.note);
            let y = doc.y + 8;
            // Column widths in the same proportions as the Excel widths, filling the page
            const totalW = t.columns.reduce((s, c) => s + c.width, 0);
            const widths = t.columns.map((c) => (c.width / totalW) * width);
            const pad = 4;
            const align = (c: Col) => (c.kind === "money" || c.kind === "number" ? "right" : "left");

            const rowHeight = (cells: string[], bold: boolean) => {
                doc.font(bold ? BOLD : REG).fontSize(8.5);
                return Math.max(...cells.map((s, i) => doc.heightOfString(s || " ", { width: widths[i]! - pad * 2 }))) + pad * 2;
            };
            const drawRow = (cells: string[], opts: { bold?: boolean; fill?: string }) => {
                const h = rowHeight(cells, !!opts.bold);
                if (y + h > bottom()) {
                    doc.addPage();
                    y = doc.page.margins.top;
                    header();
                }
                if (opts.fill) doc.rect(left, y, width, h).fill(opts.fill);
                let x = left;
                doc.font(opts.bold ? BOLD : REG).fontSize(8.5).fillColor(INK);
                cells.forEach((s, i) => {
                    doc.text(s, x + pad, y + pad, { width: widths[i]! - pad * 2, align: align(t.columns[i]!) });
                    x += widths[i]!;
                });
                doc.moveTo(left, y + h).lineTo(left + width, y + h).lineWidth(0.5).strokeColor(LINE).stroke();
                y += h;
            };
            const header = () => drawRow(t.columns.map((c) => c.header), { bold: true, fill: HEAD_BG });

            header();
            if (t.rows.length === 0) {
                doc.font(REG).fontSize(9).fillColor(MUTED).text("Nothing here yet.", left + pad, y + 6);
                return;
            }
            for (const r of t.rows) drawRow(t.columns.map((c) => text(c, r[c.key] ?? null)), {});
            if (t.total) drawRow(t.columns.map((c) => text(c, t.total![c.key] ?? null)), { bold: true });
        }
    });
}