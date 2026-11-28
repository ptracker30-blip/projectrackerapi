const day = (d) => d.toISOString().slice(0, 10);
export const toDate = (s) => new Date(`${s}T00:00:00.000Z`); // @db.Date columns are UTC midnight
/** Request body -> Prisma columns */
export const taskData = (t, position) => ({
    work: t.work,
    area: t.area,
    contractorRate: t.contractorRate,
    inHouseRate: t.inHouseRate,
    stipulated: t.stipulated,
    paid: t.paid,
    progress: t.progress,
    startDate: toDate(t.startDate),
    endDate: toDate(t.endDate),
    position,
});
/** Prisma row -> JSON the frontend expects (Decimal becomes number, dates become YYYY-MM-DD) */
export const taskDto = (t) => ({
    id: t.id,
    work: t.work,
    area: t.area,
    contractorRate: t.contractorRate,
    inHouseRate: t.inHouseRate,
    stipulated: t.stipulated.toNumber(),
    paid: t.paid.toNumber(),
    progress: t.progress,
    startDate: day(t.startDate),
    endDate: day(t.endDate),
});
/** The project number as people see it: the admin's own number, or PT-001 from the running serial */
export const numberOf = (p) => p.number ?? `PT-${String(p.serialNo).padStart(3, "0")}`;
export const projectDto = (p) => ({
    id: p.id,
    number: numberOf(p),
    customNumber: p.number !== null, // true when an admin set it
    title: p.title,
    firmName: p.firmName,
    projectCost: p.projectCost?.toNumber() ?? null,
    startDate: p.startDate ? p.startDate.toISOString().slice(0, 10) : null, // set on Edit project
    endDate: p.endDate ? p.endDate.toISOString().slice(0, 10) : null,
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    tasks: p.tasks.map(taskDto),
});
/** Lightweight shape for the project cards; `spend` from spendByProject (none yet means zero) */
const own = (d) => (d ? d.toISOString().slice(0, 10) : null);
export function summaryDto(p, spend, pinned = false) {
    const tasks = p.tasks.map(taskDto);
    const budget = tasks.reduce((s, t) => s + t.stipulated, 0);
    const progress = budget > 0
        ? tasks.reduce((s, t) => s + t.stipulated * t.progress, 0) / budget
        : tasks.length
            ? tasks.reduce((s, t) => s + t.progress, 0) / tasks.length
            : 0;
    const starts = tasks.map((t) => t.startDate).sort();
    const ends = tasks.map((t) => t.endDate).sort();
    const total = spend?.total ?? 0;
    return {
        id: p.id,
        number: numberOf(p), // PT-001, or the admin's own number
        pinned, // pinned to the top of this person's dashboard
        customNumber: p.number !== null, // an admin set it
        title: p.title,
        firmName: p.firmName,
        projectCost: p.projectCost?.toNumber() ?? null,
        // Everything spent, exactly as on the project's Overview: labour (attendance + contract work), material
        // deliveries, equipment hire and General expenses. `spent` and `totalSpent` are the same (older screens read either).
        spent: total,
        totalSpent: total,
        labourPaid: spend?.labour?.paid ?? 0, // paid to contractors so far
        materialSpent: spend?.material?.total ?? 0,
        materialExpected: spend?.material?.planned ?? 0,
        status: p.status,
        taskCount: tasks.length,
        attendanceCount: p._count?.attendance ?? 0,
        budget,
        paid: spend?.labour?.paid ?? 0,
        progress: Math.round(progress),
        // The project's own dates when set on Edit project, otherwise the work items'
        startDate: own(p.startDate) ?? starts[0] ?? null,
        endDate: own(p.endDate) ?? (ends.length > 0 ? ends[ends.length - 1] : null),
        ownStartDate: own(p.startDate), // what Edit project shows (null = not set)
        ownEndDate: own(p.endDate),
        updatedAt: p.updatedAt,
    };
}
//# sourceMappingURL=projects.mapper.js.map