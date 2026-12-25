/**
 * API route to get training statistics for the current user.
 * Used by the client-side refetch on tab focus and the in-app
 * `training-stats-updated` event. Cold-load stats are server-rendered
 * directly on /home — see lib/trainingStats.getTrainingStats.
 */

import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import {
  getDueState,
  getTrainingStats,
  getTrainingStatsLastChanged,
} from "@/lib/trainingStats";

// max-age=0 forces every nav to ask the server, but the etag fast-path
// (cheap probe + 304) means a hit costs essentially one network round-
// trip. With max-age=30 the browser previously served stale stats for
// up to 30s after a write, which hid post-review updates.
const CACHE_HEADER = "private, max-age=0, must-revalidate";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;

    // Cheap probes: when did anything for this user last change, and how
    // many cards are due right now? The due count is in the etag because
    // it changes with the clock alone (a failed card comes due again with
    // no write). The 5-minute bucket covers the remaining time-based
    // fields (streak and today's counters roll over at midnight).
    const [lastChanged, dueState] = await Promise.all([
      getTrainingStatsLastChanged(userId),
      getDueState(userId),
    ]);
    const timeBucket = Math.floor(Date.now() / (5 * 60 * 1000));
    const etag = `W/"${lastChanged}-${dueState.dueCount}-${dueState.nextDueAt ?? 0}-${timeBucket}"`;

    if (request.headers.get("if-none-match") === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: { etag, "Cache-Control": CACHE_HEADER },
      });
    }

    const stats = await getTrainingStats(userId, dueState);

    return NextResponse.json(stats, {
      headers: { etag, "Cache-Control": CACHE_HEADER },
    });
  } catch (error) {
    console.error("Error fetching training stats:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
