import { redirect } from "next/navigation";

/** The landing page arrives in a later change; until then, open the app. */
export default function Home() {
  redirect("/app");
}
