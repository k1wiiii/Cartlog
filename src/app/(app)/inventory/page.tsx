import { redirect } from "next/navigation";

// The inventory now lives on Home. Kept only so old bookmarks still work.
export default function InventoryPage() {
  redirect("/");
}
