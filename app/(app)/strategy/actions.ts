"use server";

import { revalidatePath } from "next/cache";

import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { DEFAULT_STEPS, saveStrategy } from "@/lib/services/strategy";

export async function saveStrategyAction(formData: FormData) {
  const { db, user } = await requireUser();
  const steps = [1, 2, 3].map((n) => ({
    stepNumber: n,
    purpose: String(formData.get(`purpose${n}`) ?? ""),
    delayDays: Number(formData.get(`delay${n}`)),
  }));
  try {
    await saveStrategy(db, user.id, steps);
  } catch {
    revalidatePath("/", "layout");
    redirect("/strategy?error=1");
  }
  revalidatePath("/", "layout");
  redirect("/strategy?saved=1");
}

export async function acceptDefaultsAction() {
  const { db, user } = await requireUser();
  await saveStrategy(db, user.id, DEFAULT_STEPS);
  revalidatePath("/", "layout");
  redirect("/strategy?saved=1");
}
