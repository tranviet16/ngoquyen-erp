"use server";

import { revalidatePath } from "next/cache";
import { requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { requireActiveAdmin } from "@/lib/admin/require-active-admin";
import { prisma } from "@/lib/prisma";
import { milestoneScoreSchema, type MilestoneScoreInput } from "@/lib/sl-dt/schemas";
import { z } from "zod";

export async function upsertMilestoneScore(id: number | null, input: MilestoneScoreInput) {
  await requireReleasedModuleRequest("sl-dt");
  await requireActiveAdmin();
  const data = milestoneScoreSchema.parse(input);

  if (id) {
    await prisma.slDtMilestoneScore.update({
      where: { id },
      data: { milestoneText: data.milestoneText, score: data.score, sortOrder: data.sortOrder, updatedAt: new Date() },
    });
  } else {
    await prisma.slDtMilestoneScore.create({
      data: { milestoneText: data.milestoneText, score: data.score, sortOrder: data.sortOrder },
    });
  }

  revalidatePath("/sl-dt/cau-hinh");
  revalidatePath("/sl-dt/chi-tieu");
}

export async function deleteMilestoneScore(id: number) {
  await requireReleasedModuleRequest("sl-dt");
  await requireActiveAdmin();
  if (!id || id < 1) throw new Error("Invalid id");
  await prisma.slDtMilestoneScore.delete({ where: { id } });
  revalidatePath("/sl-dt/cau-hinh");
  revalidatePath("/sl-dt/chi-tieu");
}

export async function patchMilestoneScore(id: number, patch: Record<string, unknown>) {
  await requireReleasedModuleRequest("sl-dt");
  await requireActiveAdmin();
  const current = await prisma.slDtMilestoneScore.findUnique({ where: { id } });
  if (!current) throw new Error(`Mốc #${id} không tồn tại`);
  const merged: MilestoneScoreInput = {
    milestoneText: "milestoneText" in patch ? String(patch.milestoneText ?? "") : current.milestoneText,
    score: "score" in patch ? Number(patch.score ?? 0) : current.score,
    sortOrder: "sortOrder" in patch ? Number(patch.sortOrder ?? 0) : current.sortOrder,
  };
  const data = milestoneScoreSchema.parse(merged);
  const updated = await prisma.slDtMilestoneScore.update({
    where: { id },
    data: { ...data, updatedAt: new Date() },
  });
  revalidatePath("/sl-dt/cau-hinh");
  revalidatePath("/sl-dt/chi-tieu");
  return updated;
}

export async function bulkUpsertMilestoneScores(
  rows: Array<Record<string, unknown> & { id?: number }>,
) {
  await requireReleasedModuleRequest("sl-dt");
  await requireActiveAdmin();
  const out: unknown[] = [];
  for (const row of rows) {
    const { id, ...rest } = row;
    if (id != null && id > 0) {
      out.push(await patchMilestoneScore(id, rest));
    } else {
      const data = milestoneScoreSchema.parse(rest);
      out.push(await prisma.slDtMilestoneScore.create({ data }));
    }
  }
  revalidatePath("/sl-dt/cau-hinh");
  revalidatePath("/sl-dt/chi-tieu");
  return out;
}

export async function deleteMilestoneScores(ids: number[]) {
  await requireReleasedModuleRequest("sl-dt");
  await requireActiveAdmin();
  if (!ids.length) return;
  // One delete per row keyed by id: the audit extension in lib/prisma.ts records each one (with the
  // before-image) and rejects deleteMany outside bypassAudit(). Ids that no longer exist are skipped.
  const scores = await prisma.slDtMilestoneScore.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  for (const { id } of scores) {
    await prisma.slDtMilestoneScore.delete({ where: { id } });
  }
  revalidatePath("/sl-dt/cau-hinh");
  revalidatePath("/sl-dt/chi-tieu");
}

export async function reorderMilestoneScores(ids: number[]) {
  await requireReleasedModuleRequest("sl-dt");
  await requireActiveAdmin();
  const schema = z.array(z.number().int().positive());
  const validated = schema.parse(ids);

  await prisma.$transaction(
    validated.map((id, index) =>
      prisma.slDtMilestoneScore.update({ where: { id }, data: { sortOrder: index } })
    )
  );

  revalidatePath("/sl-dt/cau-hinh");
}
