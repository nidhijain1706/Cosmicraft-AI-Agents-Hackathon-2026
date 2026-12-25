import type { Metadata, Viewport } from "next";

import { Landing } from "@/components/landing/Landing";

export const metadata: Metadata = {
  title: "REBOT · A study buddy for your desk",
  description:
    "REBOT remembers your exam, sits with you for 60 minutes a day and plays Simon Says on your breaks.",
};

export const viewport: Viewport = {
  themeColor: "#eaf1ff",
  colorScheme: "light",
};

export default function Home() {
  return <Landing />;
}
