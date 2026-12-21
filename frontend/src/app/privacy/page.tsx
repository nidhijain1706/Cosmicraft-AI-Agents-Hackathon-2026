import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy · REVA",
  description: "What REVA stores and where it goes.",
};

const LINK = "font-medium text-desk-blue-text underline decoration-desk-edge decoration-2 underline-offset-4";

export default function PrivacyPage() {
  return (
    <div className="theme-desk min-h-dvh bg-desk-sky font-ui text-desk-ink">
      <main className="mx-auto flex max-w-[680px] flex-col gap-6 px-5 py-20 text-[18px] leading-[1.6] sm:px-8">
        <Link href="/" className={`${LINK} w-fit`}>
          ← REVA
        </Link>
        <h1 className="font-display text-[clamp(44px,6vw,72px)] leading-[0.98] tracking-[-0.035em]">Privacy</h1>
        <p className="text-desk-pencil">
          REVA is a hackathon project. There are no accounts: &ldquo;Sign in&rdquo; simply opens the app.
        </p>
        <h2 className="font-display text-[28px] tracking-[-0.02em]">What REVA keeps</h2>
        <p className="text-desk-pencil">
          The facts you tell REVA, your chat history, focus sprints, coins, wardrobe and streak are saved in the
          database of the REVA backend that serves this app.
        </p>
        <p className="text-desk-pencil">
          <strong className="font-medium text-desk-ink">Everyone using one REVA shares it.</strong> Without accounts,
          every visitor to the same deployment talks to the same REVA: what you tell it can be seen by the next
          person who opens the app, so don&rsquo;t share anything private on a public demo.
        </p>
        <h2 className="font-display text-[28px] tracking-[-0.02em]">Where your messages go</h2>
        <p className="text-desk-pencil">
          To reply, the backend sends your message and the memories it needs to the language model provider it is
          set up with (Google, OpenAI or Anthropic). Ideas you type in the Studio go there too. In mock mode
          nothing leaves the backend.
        </p>
        <h2 className="font-display text-[28px] tracking-[-0.02em]">Changing your mind</h2>
        <p className="text-desk-pencil">
          The <Link href="/app/memory" className={LINK}>Memory</Link> page shows everything REVA remembers. Edit or
          delete any fact there, or choose &ldquo;Forget everything&rdquo; to clear your memories, coins, wardrobe,
          streak and chat history. Because the REVA is shared, that clears it for everyone using it.
        </p>
      </main>
    </div>
  );
}
