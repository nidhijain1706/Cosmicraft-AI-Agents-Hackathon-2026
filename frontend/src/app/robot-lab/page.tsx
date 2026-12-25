import type { Metadata } from "next";

import { RobotLab } from "@/components/RobotLab";

export const metadata: Metadata = {
  title: "Robot lab · REBOT",
  robots: { index: false },
};

export default function RobotLabPage() {
  return <RobotLab />;
}
