import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../lib/error.js";
import { dayKeyIn } from "../punches/punch.calc.js";
import { projectSpend } from "../projects/spend.service.js";
import { numberOf } from "../projects/projects.mapper.js";
import { getEstimate, listEstimates } from "../material-estimates/materialEstimates.service.js";
import { listPurchases } from "../material-purchases/materialPurchases.service.js";
import { person, records, subcontract, team } from "../labour-simple/labourSimple.service.js";
import { projectEquipment } from "../equipment/equipment.service.js";
import { listExpenses } from "../expenses/expenses.service.js";
import { listProjectDrawings } from "../drawings/projectDrawings.service.js";

/*
 * The project backup, read once from the same functions the app's screens use, so every figure matches the app.
 * Turned into plain tables (columns + rows) that the Excel and PDF builders both draw; plus the list of bill and
 * drawing files for the ZIP. Nothing is written; archived entries are left out, as everywhere in the app.
 */

export const SECTIONS = ["overview", "estimate", "materials", "attendance", "labourBills", "subcontract", "equipment", "expenses", "files", "activity"] as const;
export type SectionKey = (typeof SECTIONS)[number];

export type Kind = "text" | "money" | "number" | "date";
export interface Col {
    header: string;
    key: string;
    width: number; // in characters, for Excel; the PDF shares the page in the same proportions
    kind?: Kind;
}
export type Cell = string | number | null;
export interface Table {
    section: SectionKey;
    title: string; // also the Excel sheet name (kept short)
    note?: string;
    columns: Col[];
    rows: Record<string, Cell>[];
    total?: Record<string, Cell>; // a last row in bold
}
export interface BackupFile {
    folder: string; // "Bills/Materials"
    name: string; // "21-11-2026 Cement" (the extension is added from the file)
    url: string;
}
export interface Backup {
    project: { number: string; title: string; firm: string | null; cost: number | null; start: string | null; end: string | null };
    madeOn: string; // today, YYYY-MM-DD
    madeBy: string;
    tables: Table[];
    files: BackupFile[];
}

const sum = (rows: Record<string, Cell>[], key: string) => Math.round(rows.reduce((s, r) => s + (typeof r[key] === "number" ? (r[key] as number) : 0), 0) * 100) / 100;
const dmy = (ymd: string) => `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}`;

export async function gatherBackup(userId: string, projectId: string, want: SectionKey[]): Promise<Backup> {
    const p = await prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, serialNo: true, number: true, title: true, firmName: true, projectCost: true, startDate: true, endDate: true },
    });
    if (!p) throw new HttpError(404, "That project is no longer there.");
    const me = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    const has = (s: SectionKey) => want.includes(s);
    const tables: Table[] = [];
    const files: BackupFile[] = [];
    const today = dayKeyIn(new Date());

    /* Overview: the money summary, the same figures as the Overview tab */
    if (has("overview")) {
        const m = await projectSpend(userId, projectId);
        const cost = p.projectCost?.toNumber() ?? null;
        const rows: Record<string, Cell>[] = [
            { head: "Project cost (our budget)", amount: cost },
            { head: "Labour paid", amount: m.labour.spent },
            { head: "Materials (deliveries)", amount: m.material.deliveries },
            { head: "Equipment (items at this site and hire)", amount: m.equipment },
            { head: "General expenses", amount: m.general },
            { head: "Spent so far", amount: m.total },
            { head: "Remaining project amount", amount: cost === null ? null : Math.round((cost - m.total) * 100) / 100 },
            { head: "Labour still to pay (not counted as spent)", amount: m.labour.toPay },
            { head: "Labour paid ahead", amount: m.labour.ahead },
        ];
        tables.push({ section: "overview", title: "Overview", columns: [{ header: "Head", key: "head", width: 44 }, { header: "Amount", key: "amount", width: 18, kind: "money" }], rows });
    }

    /* Material estimate: every line of every estimate */
    if (has("estimate")) {
        const list = await listEstimates(userId, projectId);
        const rows: Record<string, Cell>[] = [];
        for (const e of list.estimates) {
            const d = await getEstimate(userId, projectId, e.id);
            for (const l of d.lines.filter((x) => x.name.trim() !== "")) rows.push({ estimate: d.name, name: l.name, unit: l.unit, quantity: l.quantity, rate: l.rate, amount: l.amount });
        }
        tables.push({
            section: "estimate",
            title: "Material estimate",
            columns: [
                { header: "Estimate", key: "estimate", width: 22 },
                { header: "Material", key: "name", width: 30 },
                { header: "Unit", key: "unit", width: 8 },
                { header: "Quantity", key: "quantity", width: 12, kind: "number" },
                { header: "Rate", key: "rate", width: 12, kind: "money" },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
            ],
            rows,
            total: { estimate: "Total", amount: sum(rows, "amount") },
        });
    }

    /* Materials and their deliveries (with the bill files) */
    if (has("materials")) {
        const book = await listPurchases(userId, projectId);
        const mats = book.items.map((i) => ({ section: i.section, name: i.name, unit: i.unit, quantity: i.quantity, rate: i.rate, amount: i.amount, arrived: i.arrived, spent: i.spent }));
        tables.push({
            section: "materials",
            title: "Materials",
            columns: [
                { header: "Section", key: "section", width: 14 },
                { header: "Material", key: "name", width: 28 },
                { header: "Unit", key: "unit", width: 8 },
                { header: "Ordered", key: "quantity", width: 11, kind: "number" },
                { header: "Planned rate", key: "rate", width: 13, kind: "money" },
                { header: "Planned amount", key: "amount", width: 15, kind: "money" },
                { header: "Arrived", key: "arrived", width: 11, kind: "number" },
                { header: "Spent", key: "spent", width: 15, kind: "money" },
            ],
            rows: mats,
            total: { section: "Total", amount: sum(mats, "amount"), spent: sum(mats, "spent") },
        });
        const dels: Record<string, Cell>[] = [];
        for (const i of book.items) {
            if (i.billUrl) files.push({ folder: "Bills/Materials", name: `${dmy(i.date)} ${i.name} (order)`, url: i.billUrl });
            for (const d of i.deliveries) {
                dels.push({ date: d.date, name: i.name, quantity: d.quantity, unit: i.unit, rate: d.ratePending ? null : d.rate, amount: d.ratePending ? null : d.amount, note: d.note, bill: d.billUrl ? "Yes" : "" });
                if (d.billUrl) files.push({ folder: "Bills/Materials", name: `${dmy(d.date)} ${i.name}`, url: d.billUrl });
            }
        }
        dels.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        tables.push({
            section: "materials",
            title: "Deliveries",
            columns: [
                { header: "Date", key: "date", width: 12, kind: "date" },
                { header: "Material", key: "name", width: 26 },
                { header: "Quantity", key: "quantity", width: 11, kind: "number" },
                { header: "Unit", key: "unit", width: 8 },
                { header: "Rate", key: "rate", width: 12, kind: "money" },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
                { header: "Note", key: "note", width: 26 },
                { header: "Bill", key: "bill", width: 6 },
            ],
            rows: dels,
            total: { date: "Total", amount: sum(dels, "amount") },
        });
    }

    /* Labour attendance: every day marked */
    if (has("attendance")) {
        const r = await records(userId, projectId, { from: "2000-01-01", to: today });
        const rows = r.items.map((d) => ({ date: d.date, who: d.contractorName, work: d.work, workers: d.workers, hours: d.hours, ot: d.otHours, amount: d.amount }));
        tables.push({
            section: "attendance",
            title: "Attendance",
            columns: [
                { header: "Date", key: "date", width: 12, kind: "date" },
                { header: "Team head or person", key: "who", width: 26 },
                { header: "Work", key: "work", width: 22 },
                { header: "Labour", key: "workers", width: 9, kind: "number" },
                { header: "Hours", key: "hours", width: 9, kind: "number" },
                { header: "OT hours", key: "ot", width: 10, kind: "number" },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
            ],
            rows,
            total: { date: "Total", amount: r.total },
        });
    }

    /* Labour bills and payments: per person, then every bill and every payment (with bill papers) */
    if (has("labourBills")) {
        const t = await team(userId, projectId);
        tables.push({
            section: "labourBills",
            title: "Labour summary",
            columns: [
                { header: "Name", key: "name", width: 28 },
                { header: "Attendance amount", key: "earned", width: 17, kind: "money" },
                { header: "Billed", key: "billed", width: 15, kind: "money" },
                { header: "Paid", key: "paid", width: 15, kind: "money" },
                { header: "To pay (− = paid ahead)", key: "toPay", width: 20, kind: "money" },
            ],
            rows: t.items.map((i) => ({ name: i.name, earned: i.earned, billed: i.billed, paid: i.paid, toPay: i.toPay })),
            total: { name: "Total", earned: t.totals.earned, billed: t.totals.billed, paid: t.totals.paid, toPay: t.totals.toPay },
        });
        const bills: Record<string, Cell>[] = [];
        const pays: Record<string, Cell>[] = [];
        for (const i of t.items) {
            const d = await person(userId, projectId, i.name);
            for (const b of d.bills) {
                bills.push({ name: i.name, from: b.from, to: b.to, amount: b.amount, note: b.note, bill: b.fileUrl ? "Yes" : "" });
                if (b.fileUrl) files.push({ folder: "Bills/Labour", name: `${i.name} ${dmy(b.from)} to ${dmy(b.to)}`, url: b.fileUrl });
            }
            for (const x of d.payments) pays.push({ name: i.name, date: x.date, amount: x.amount, note: x.remark });
        }
        tables.push({
            section: "labourBills",
            title: "Labour bills",
            columns: [
                { header: "Name", key: "name", width: 26 },
                { header: "From", key: "from", width: 12, kind: "date" },
                { header: "To", key: "to", width: 12, kind: "date" },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
                { header: "Note", key: "note", width: 26 },
                { header: "Bill", key: "bill", width: 6 },
            ],
            rows: bills,
            total: { name: "Total", amount: sum(bills, "amount") },
        });
        pays.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        tables.push({
            section: "labourBills",
            title: "Labour payments",
            columns: [
                { header: "Name", key: "name", width: 26 },
                { header: "Date paid", key: "date", width: 12, kind: "date" },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
                { header: "Note", key: "note", width: 30 },
            ],
            rows: pays,
            total: { name: "Total", amount: sum(pays, "amount") },
        });
    }

    /* Subcontract: works with done till date, and payments */
    if (has("subcontract")) {
        const s = await subcontract(userId, projectId);
        const works: Record<string, Cell>[] = [];
        const pays: Record<string, Cell>[] = [];
        for (const x of s.people) {
            for (const w of x.works) works.push({ name: x.name, work: w.work, unit: w.unit, total: w.total, done: w.done, rate: w.rate, amount: w.amount, paid: w.paid, toPay: w.toPay });
            for (const y of x.payments) pays.push({ name: x.name, date: y.date, work: y.work ?? "Advance", amount: y.amount, note: y.remark });
        }
        tables.push({
            section: "subcontract",
            title: "Subcontract work",
            columns: [
                { header: "Subcontractor", key: "name", width: 22 },
                { header: "Work", key: "work", width: 24 },
                { header: "Unit", key: "unit", width: 7 },
                { header: "Given", key: "total", width: 10, kind: "number" },
                { header: "Done till date", key: "done", width: 12, kind: "number" },
                { header: "Rate", key: "rate", width: 11, kind: "money" },
                { header: "Amount", key: "amount", width: 14, kind: "money" },
                { header: "Paid", key: "paid", width: 14, kind: "money" },
                { header: "To pay", key: "toPay", width: 14, kind: "money" },
            ],
            rows: works,
            total: { name: "Total", amount: s.totals.done, paid: s.totals.paid, toPay: s.totals.toPay },
        });
        pays.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        tables.push({
            section: "subcontract",
            title: "Subcontract payments",
            columns: [
                { header: "Subcontractor", key: "name", width: 22 },
                { header: "Date", key: "date", width: 12, kind: "date" },
                { header: "For work", key: "work", width: 24 },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
                { header: "Note", key: "note", width: 26 },
            ],
            rows: pays,
            total: { name: "Total", amount: sum(pays, "amount") },
        });
    }

    /* Equipment at this site now, and earlier (with bills) */
    if (has("equipment")) {
        const e = await projectEquipment(userId, projectId);
        const rows: Record<string, Cell>[] = e.items.map((i) => ({
            number: i.number,
            name: i.name,
            here: i.here,
            unit: i.unit,
            since: i.since,
            cost: i.unitCost,
            hire: i.hireSoFar,
            status: "Here now",
        }));
        for (const x of e.earlier) rows.push({ number: "", name: x.name, here: 0, unit: x.unit, since: null, cost: null, hire: x.hireSoFar, status: "Was here earlier" });
        for (const i of e.items) if (i.billUrl) files.push({ folder: "Bills/Equipment", name: `${i.number} ${i.name}`, url: i.billUrl });
        tables.push({
            section: "equipment",
            title: "Equipment",
            columns: [
                { header: "Number", key: "number", width: 10 },
                { header: "Item", key: "name", width: 28 },
                { header: "Here", key: "here", width: 8, kind: "number" },
                { header: "Unit", key: "unit", width: 8 },
                { header: "Here since", key: "since", width: 12, kind: "date" },
                { header: "Cost each", key: "cost", width: 14, kind: "money" },
                { header: "Hire so far", key: "hire", width: 14, kind: "money" },
                { header: "Status", key: "status", width: 16 },
            ],
            rows,
            total: { number: "Total", hire: e.totals.hireSoFar },
        });
    }

    /* General expenses (with bills) */
    if (has("expenses")) {
        const x = await listExpenses(userId, projectId);
        const rows = x.items.map((e) => ({ date: e.date, category: e.category, purpose: e.purpose, amount: e.amount, remark: e.remark, bill: e.billUrl ? "Yes" : "" }));
        for (const e of x.items) if (e.billUrl) files.push({ folder: "Bills/General expenses", name: `${dmy(e.date)} ${e.purpose}`, url: e.billUrl });
        tables.push({
            section: "expenses",
            title: "General expenses",
            columns: [
                { header: "Date", key: "date", width: 12, kind: "date" },
                { header: "Section", key: "category", width: 11 },
                { header: "Purpose", key: "purpose", width: 28 },
                { header: "Amount", key: "amount", width: 15, kind: "money" },
                { header: "Remark", key: "remark", width: 28 },
                { header: "Bill", key: "bill", width: 6 },
            ],
            rows,
            total: { date: "Total", amount: sum(rows, "amount") },
        });
    }

    /* Project files: the list, and the files themselves for the ZIP */
    if (has("files")) {
        const d = await listProjectDrawings(userId, projectId);
        const rows = d.drawings.map((f) => ({ number: f.number ?? "", title: f.title, revision: f.revision, type: f.format.toUpperCase(), added: f.createdAt.toISOString().slice(0, 10) }));
        for (const f of d.drawings) files.push({ folder: "Project files", name: `${f.number ?? ""} ${f.title}`.trim(), url: f.downloadUrl });
        tables.push({
            section: "files",
            title: "Project files",
            columns: [
                { header: "Number", key: "number", width: 12 },
                { header: "Title", key: "title", width: 36 },
                { header: "Revision", key: "revision", width: 10, kind: "number" },
                { header: "Type", key: "type", width: 8 },
                { header: "Added on", key: "added", width: 12, kind: "date" },
            ],
            rows,
        });
    }

    /* Activity log: who changed what, newest first */
    if (has("activity")) {
        const log = await prisma.auditLog.findMany({
            where: { projectId },
            orderBy: { createdAt: "desc" },
            take: 5000,
            select: { createdAt: true, actorEmail: true, summary: true, actor: { select: { name: true } } },
        });
        tables.push({
            section: "activity",
            title: "Activity log",
            columns: [
                { header: "Date", key: "date", width: 12, kind: "date" },
                { header: "Time", key: "time", width: 8 },
                { header: "Who", key: "who", width: 22 },
                { header: "What happened", key: "what", width: 60 },
            ],
            rows: log.map((a) => ({
                date: dayKeyIn(a.createdAt),
                time: a.createdAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }),
                who: a.actor?.name || a.actorEmail,
                what: a.summary,
            })),
        });
    }

    return {
        project: {
            number: numberOf(p),
            title: p.title,
            firm: p.firmName,
            cost: p.projectCost?.toNumber() ?? null,
            start: p.startDate ? p.startDate.toISOString().slice(0, 10) : null,
            end: p.endDate ? p.endDate.toISOString().slice(0, 10) : null,
        },
        madeOn: today,
        madeBy: me?.name || me?.email || "Admin",
        tables,
        files,
    };
}