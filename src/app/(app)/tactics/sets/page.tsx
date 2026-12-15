import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import CustomSetsClient from "@/components/CustomSetsClient";

export default async function CustomSetsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.email) {
    return <div>Please sign in to access your sets</div>;
  }
  return <CustomSetsClient />;
}
