import { redirect } from "next/navigation";

// Scanning is now part of the single add-purchase page.
export default function ScanReceiptPage() {
  redirect("/purchases/new?mode=scan");
}
