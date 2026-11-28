import type { Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { HttpError } from "../../lib/error.js";
import { getUserAccess } from "../../lib/projectAccess.js";
import { recordAudit } from "../audit/audit.service.js";
import { gatherBackup, SECTIONS, type BackupFile, type SectionKey } from "./backup.data.js";
import { buildExcel } from "./backup.excel.js";
import { buildPdf } from "./backup.pdf.js";

/*
 * GET /projects/:id/backup?format=zip|xlsx|pdf&sections=overview,materials,…  (admins only)
 *   zip   the Excel workbook + the PDF report + every bill and project file, in folders
 *   xlsx  the Excel workbook alone      pdf  the PDF report alone
 * Built from the data as it is now; nothing is saved except one line in the activity log.
 */

export type Format = "zip" | "xlsx" | "pdf";

/** The bits of a ZIP writer we use */
interface Zip {
    pipe(to: NodeJS.WritableStream): unknown;
    append(source: Buffer | string, data: { name: string }): unknown;
    finalize(): Promise<void>;
    on(event: string, fn: (err: Error) => void): unknown;
}

/**
 * The ZIP writer from "archiver", whichever version is installed: older ones give a function (default export),
 * newer ones give a ZipArchive class (named export). Loaded when a ZIP is asked for.
 */
async function makeZip(): Promise<Zip> {
    const mod = (await import("archiver")) as unknown as Record<string, unknown>;
    const opts = { zlib: { level: 6 } };
    const ZipArchive = mod.ZipArchive as (new (o: typeof opts) => Zip) | undefined;
    if (typeof ZipArchive === "function") return new ZipArchive(opts);
    const fn = (typeof mod.default === "function" ? mod.default : typeof mod.archiver === "function" ? mod.archiver : mod) as unknown;
    if (typeof fn === "function") return (fn as (f: string, o: typeof opts) => Zip)("zip", opts);
    throw new Error("The archiver package couldn't be loaded. Run npm install archiver in the backend.");
}

/** A file name that works on Windows, phones and in a ZIP: no / \ : * ? " < > |, no doubled spaces, not too long */
const safe = (s: string) =>
    s
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 90) || "file";

/** The extension a downloaded file should have, from its link (Cloudinary links end in .pdf, .jpg …) */
const extOf = (url: string) => {
    const m = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(new URL(url).pathname);
    return m ? `.${m[1]!.toLowerCase()}` : "";
};

/** Sends a download with a name the browser keeps (ASCII copy plus the exact UTF-8 name) */
function sendAs(res: Response, name: string, type: string) {
    const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
    res.setHeader("Content-Type", type);
    res.setHeader("Content-Disposition", `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader("Cache-Control", "no-store");
}

export async function downloadBackup(userId: string, projectId: string, format: Format, sectionList: string | undefined, res: Response) {
    const access = await getUserAccess(userId);
    if (!access.isAdmin) throw new HttpError(403, "Only an admin can download a project backup.");
    const wanted = (sectionList ? sectionList.split(",") : [...SECTIONS]).map((s) => s.trim()).filter((s): s is SectionKey => (SECTIONS as readonly string[]).includes(s));
    if (wanted.length === 0) throw new HttpError(400, "Pick at least one section.");

    const data = await gatherBackup(userId, projectId, wanted);
    const base = safe(`${data.project.number} ${data.project.title}`);
    const stamp = data.madeOn.split("-").reverse().join("-"); // 28-11-2026

    // The activity log: who took a backup, of what (never blocks the download)
    await recordAudit(prisma, {
        projectId,
        actorId: userId,
        action: "project.backup",
        entityType: "project",
        entityId: projectId,
        summary: `Downloaded a backup (${format === "zip" ? "ZIP" : format === "xlsx" ? "Excel" : "PDF"}) · ${data.project.number}`,
    }).catch(() => { });

    if (format === "xlsx") {
        const buf = await buildExcel(data);
        sendAs(res, `${base} ${stamp}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.end(buf);
        return;
    }
    if (format === "pdf") {
        const buf = await buildPdf(data);
        sendAs(res, `${base} report ${stamp}.pdf`, "application/pdf");
        res.end(buf);
        return;
    }

    // ZIP: built as it is sent, so even a big project starts downloading straight away
    const [xlsx, pdf] = await Promise.all([buildExcel(data), buildPdf(data)]);
    sendAs(res, `${base} backup ${stamp}.zip`, "application/zip");
    const zip = await makeZip();
    zip.on("warning", () => { });
    zip.on("error", (err) => res.destroy(err));
    zip.pipe(res);
    zip.append(xlsx, { name: `${base}.xlsx` });
    zip.append(pdf, { name: `${base} report.pdf` });

    // The bill photos and PDFs and the project files, a few at a time; one that can't be fetched is listed instead
    const missing: string[] = [];
    const names = new Set<string>();
    const unique = (f: BackupFile, ext: string) => {
        let name = `${f.folder}/${safe(f.name)}${ext}`;
        for (let n = 2; names.has(name.toLowerCase()); n++) name = `${f.folder}/${safe(f.name)} (${n})${ext}`;
        names.add(name.toLowerCase());
        return name;
    };
    const queue = [...data.files];
    const worker = async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
            try {
                const r = await fetch(f.url, { signal: AbortSignal.timeout(30_000) });
                if (!r.ok) throw new Error(String(r.status));
                zip.append(Buffer.from(await r.arrayBuffer()), { name: unique(f, extOf(f.url)) });
            } catch {
                missing.push(`${f.folder}/${f.name}`);
            }
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (missing.length > 0) zip.append(`These files could not be fetched when the backup was made:\r\n\r\n${missing.join("\r\n")}\r\n`, { name: "Files not included.txt" });
    await zip.finalize();
}