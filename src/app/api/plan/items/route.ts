/**
 * POST /api/plan/items
 * Body: one item { date, category, title, minutes?, notes?, link?, targetCount? }
 *       or { items: [...] } with up to MAX_ITEMS_PER_REQUEST items.
 * → 201 { items: PlanItemView[] }
 */
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { MAX_ITEMS_PER_REQUEST, validatePlanItem, type PlanItemInput } from "@/lib/plan";
import { PlanLimitError, createItems } from "@/lib/planStore";

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const rawItems: unknown[] = Array.isArray(body?.items) ? body.items : body ? [body] : [];
  if (rawItems.length === 0) {
    return NextResponse.json({ error: "No items given" }, { status: 400 });
  }
  if (rawItems.length > MAX_ITEMS_PER_REQUEST) {
    return NextResponse.json(
      { error: `At most ${MAX_ITEMS_PER_REQUEST} items per request` },
      { status: 400 },
    );
  }
  const inputs: PlanItemInput[] = [];
  for (const [i, raw] of rawItems.entries()) {
    const v = validatePlanItem(raw);
    if (!v.ok) {
      return NextResponse.json({ error: `Item ${i + 1}: ${v.error}` }, { status: 400 });
    }
    inputs.push(v.value);
  }
  try {
    const items = await createItems(session.user.id, inputs);
    return NextResponse.json({ items }, { status: 201 });
  } catch (err) {
    if (err instanceof PlanLimitError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}
