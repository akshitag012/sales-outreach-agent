"use server";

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
    redirect("/strategy?error=1");
  }
  redirect("/strategy?saved=1");
}

export async function acceptDefaultsAction() {
  const { db, user } = await requireUser();
  await saveStrategy(db, user.id, DEFAULT_STEPS);
  redirect("/strategy?saved=1");
}
