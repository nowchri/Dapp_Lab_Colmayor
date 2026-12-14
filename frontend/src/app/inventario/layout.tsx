import type { ReactNode } from "react";
import { requireSession } from "@/lib/guard";

export default async function Guard({ children }: { children: ReactNode }) {
  await requireSession();
  return children;
}
