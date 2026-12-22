/** Card art for the Games page: one decorative icon per game in the registry. */

import { SpaceIcon } from "@/components/games/SpaceIcons";

export function SimonIcon({ className = "" }: { className?: string }) {
  // The Simon ring: four pads around an Ink hub.
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={className}>
      <path d="M20 2a18 18 0 0 1 18 18H28a8 8 0 0 0-8-8Z" fill="#2350ff" />
      <path d="M38 20a18 18 0 0 1-18 18V28a8 8 0 0 0 8-8Z" fill="#ffc83d" />
      <path d="M20 38A18 18 0 0 1 2 20h10a8 8 0 0 0 8 8Z" fill="#2fcb8a" />
      <path d="M2 20A18 18 0 0 1 20 2v10a8 8 0 0 0-8 8Z" fill="#ff5b3a" />
      <circle cx="20" cy="20" r="7.5" fill="#121a33" />
    </svg>
  );
}

export function StarMatchIcon({ className = "" }: { className?: string }) {
  return <SpaceIcon icon="rocket" className={className} />;
}

export function QuizIcon({ className = "" }: { className?: string }) {
  // A speech bubble with a lightning bolt: quick questions.
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <path d="M8 10h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H22l-9 7v-7H8a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4Z" fill="#2350ff" />
      <path d="M27 13l-9 12h7l-3 9 9-12h-7Z" fill="#ffc83d" stroke="#121a33" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
