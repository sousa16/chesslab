import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import PlanClient from "@/components/PlanClient";

export default async function PlanPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return <div>Please sign in to see your training plan</div>;
  }
  return <PlanClient />;
}
