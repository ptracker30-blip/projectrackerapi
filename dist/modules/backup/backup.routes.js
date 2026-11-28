import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../../middleware/auth.js";
import { HttpError } from "../../lib/error.js";
import { downloadBackup } from "./backup.service.js";
/** GET /projects/:id/backup?format=zip|xlsx|pdf&sections=… : a project's backup, for admins (checked inside) */
const router = Router();
const query = z.object({
    format: z.enum(["zip", "xlsx", "pdf"]).default("zip"),
    sections: z.string().max(300).optional(),
});
router.get("/projects/:id/backup", requireAuth, async (req, res) => {
    const q = query.safeParse(req.query);
    if (!q.success)
        throw new HttpError(400, "Choose ZIP, Excel or PDF.");
    await downloadBackup(req.user.sub, req.params.id, q.data.format, q.data.sections, res);
});
export default router;
//# sourceMappingURL=backup.routes.js.map