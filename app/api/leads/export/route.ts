import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { leadsCsv } from "@/lib/services/export";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return new NextResponse("Unauthorized", { status: 401 });
  const csv = await leadsCsv(await getDb(), session.user.id);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
