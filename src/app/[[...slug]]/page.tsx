import { redirect, notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import Workspace from "@/components/workspace";
import Link from "next/link";
export const dynamic = "force-dynamic";
export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = ["dashboard"] } = await params;
  const route = slug.join("/");
  const routes = ["dashboard", "categories", "components", "contracts", "allocations", "claims/monthly", "claims/matrix", "claims/history", "quotas", "forecast", "months", "imports", "reports", "ber-models", "users", "audit-logs", "settings"];
  if (!routes.includes(route) && !/^components\/[a-f\d]{24}$/i.test(route)) notFound();
  let user;
  try { user = await currentUser(); } catch { return <main className="system-error"><h1>C-Claim</h1><h2>Database unavailable</h2><p>Check the MongoDB connection, then reload this page.</p><Link href="/login">Return to sign in</Link></main>; }
  if (!user) redirect("/login");
  if (["users", "audit-logs", "settings", "imports"].includes(route) && user.role !== "Admin") return <main className="system-error"><h1>Access restricted</h1><p>This page requires an administrator account.</p><Link href="/dashboard">Back to dashboard</Link></main>;
  return <Workspace key={route} route={route} user={{ name: user.name, role: user.role }} />;
}
