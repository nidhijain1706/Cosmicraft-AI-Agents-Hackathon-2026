import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy · REBOT",
  description: "What REBOT stores and where it goes.",
};

const LINK = "font-medium text-desk-blue-text underline decoration-desk-edge decoration-2 underline-offset-4";

export default function PrivacyPage() {
  return (
    <div className="theme-desk min-h-dvh bg-desk-sky font-ui text-desk-ink">
      <main className="mx-auto flex max-w-[680px] flex-col gap-6 px-5 py-20 text-[18px] leading-[1.6] sm:px-8">
        <Link href="/" className={`${LINK} w-fit`}>
          ← REBOT
        </Link>
        <h1 className="font-display text-[clamp(44px,6vw,72px)] leading-[0.98] tracking-[-0.035em]">Privacy</h1>
        <p className="text-desk-pencil">
          REBOT is a hackathon project. There are no accounts: &ldquo;Meet REBOT&rdquo; simply opens the app.
        </p>
        <h2 className="font-display text-[28px] tracking-[-0.02em]">What REBOT keeps</h2>
        <p className="text-desk-pencil">
          The facts you tell REBOT, your chat history, focus sprints, coins, wardrobe and streak are saved in the
          database of the REBOT backend that serves this app.
        </p>
        <p className="text-desk-pencil">
          <strong className="font-medium text-desk-ink">Everyone using one REBOT shares it.</strong> Without accounts,
          every visitor to the same deployment talks to the same REBOT: what you tell it can be seen by the next
          person who opens the app, so don&rsquo;t share anything private on a public demo.
        </p>
        <h2 className="font-display text-[28px] tracking-[-0.02em]">Where your messages go</h2>
        <p className="text-desk-pencil">
          To reply, the backend sends your message and the memories it needs to the language model provider it is
          set up with (Google, OpenAI or Anthropic). In mock mode
          nothing leaves the backend.
        </p>
        <h2 id="focus-cam" className="scroll-mt-8 font-display text-[28px] tracking-[-0.02em]">
          Focus Cam (optional, off by default)
        </h2>
        <p className="text-desk-pencil">
          On the Focus page you can turn on Focus Cam. It lets REBOT notice when, for about a minute, you seem away
          from your desk, look sleepy (eyes closing or head drooping), keep your head turned away, or use your phone
          with your head down, or when you yawn a few times, and then check in kindly, at most once every five
          minutes. Nothing starts until you agree to a short explanation and press
          the button.
        </p>
        <p className="text-desk-pencil">
          <strong className="font-medium text-desk-ink">Your video never leaves your device.</strong> The camera is
          analysed in your browser with Google&rsquo;s MediaPipe (<code>@mediapipe/tasks-vision</code>), about two to
          three frames a second. No video, photo or face data is recorded, saved or uploaded. When REBOT checks in,
          the backend gets only what kind of check-in it is (like &ldquo;sleepy&rdquo; or &ldquo;away&rdquo;) and for
          how long. The first time, your browser downloads the face and phone models from Google and jsDelivr; no
          video goes with that.
        </p>
        <p className="text-desk-pencil">
          While it&rsquo;s on, a &ldquo;Camera on&rdquo; light shows, and Pause or Turn off stops the camera in one
          click. It pauses itself during breaks and games. It never takes coins or breaks your streak; a sprint done
          with Focus Cam on may earn a small bonus. If REBOT guesses wrong, &ldquo;That&rsquo;s not right&rdquo; makes
          her back off and can save a short note like &ldquo;often reads with head down&rdquo;.
        </p>
        <p className="text-desk-pencil">
          The backend keeps only whether Focus Cam is on, how many check-ins happened today and that optional note.
          &ldquo;Forget everything&rdquo; on the Memory page clears them.
        </p>
        <p className="text-desk-pencil">
          <strong className="font-medium text-desk-ink">Under 18, or on a school or family device?</strong> Please
          check with a parent, guardian or teacher before you turn on the camera.
        </p>
        <h2 id="screen-watch" className="scroll-mt-8 font-display text-[28px] tracking-[-0.02em]">
          Screen Watch (optional, off by default)
        </h2>
        <p className="text-desk-pencil">
          Also on the Focus page, Screen Watch lets REBOT notice when a distracting site or another tab has held you
          for about three minutes, and ask kindly whether it&rsquo;s for studying or a little break. Quick switches
          don&rsquo;t count, and nothing starts until you agree to a short explanation and press the button. It works
          in one of two ways:
        </p>
        <ul className="list-disc space-y-2 pl-6 text-desk-pencil">
          <li>
            <strong className="font-medium text-desk-ink">With the REBOT Screen Watch extension</strong> (optional,
            for Chrome and other Chromium browsers, in <code>extensions/rebot-screen-watch</code>), REBOT learns only
            the name of the site in your active tab, like <code>youtube.com</code>. The extension cuts the name out
            of the address itself and never reads or sends the rest of the address, the page&rsquo;s title or its
            contents. It has no access to any page and takes no screenshots.
          </li>
          <li>
            <strong className="font-medium text-desk-ink">Without it</strong>, REBOT only knows whether you&rsquo;ve
            left her tab (your browser&rsquo;s Page Visibility API), not where you went.
          </li>
        </ul>
        <p className="text-desk-pencil">
          You choose which sites count: your study sites (REBOT never asks about them) and your distractions, on the
          Focus page. A site on neither list, like YouTube, counts too, and REBOT asks instead of assuming. While
          it&rsquo;s on, a &ldquo;Screen watch on&rdquo; light shows, and Pause or Turn off stops it in one click. It
          pauses itself during breaks and games and never takes coins or breaks your streak.
        </p>
        <p className="text-desk-pencil">
          <strong className="font-medium text-desk-ink">No browsing history is kept.</strong> When REBOT checks in,
          the backend gets the kind of check-in, the site&rsquo;s name if there is one, and how long it lasted. It
          keeps only whether Screen Watch is on, your two site lists and how many check-ins happened today.
          &ldquo;Forget everything&rdquo; on the Memory page clears them.
        </p>
        <p className="text-desk-pencil">
          <strong className="font-medium text-desk-ink">Under 18, or on a school or family device?</strong> Please
          check with a parent, guardian or teacher before you turn on Screen Watch or add the extension.
        </p>
        <h2 className="font-display text-[28px] tracking-[-0.02em]">Changing your mind</h2>
        <p className="text-desk-pencil">
          The <Link href="/app/memory" className={LINK}>Memory</Link> page shows everything REBOT remembers. Edit or
          delete any fact there, or choose &ldquo;Forget everything&rdquo; to clear your memories, coins, wardrobe,
          streak and chat history. Because the REBOT is shared, that clears it for everyone using it.
        </p>
      </main>
    </div>
  );
}
