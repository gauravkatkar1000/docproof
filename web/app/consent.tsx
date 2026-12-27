"use client"; // asked once per browser, before the first question

export const CONSENT_KEY = "consent";

type Props = { onAgree: () => void; waiting?: string };

export default function Consent({ onAgree, waiting }: Props) {
  return (
    <label className="mb-2 flex gap-2 rounded-xl border border-amber-600/50 bg-surface p-3 text-sm">
      <input
        type="checkbox"
        onChange={() => {
          localStorage.setItem(CONSENT_KEY, "yes");
          onAgree();
        }}
      />
      <span>
        {waiting && <strong className="block">Tick this box to send: &ldquo;{waiting}&rdquo;</strong>}
        I understand my questions and answers are saved, can be read by the site owner, and are sent to
        AI providers (Google, Groq, Cohere). I won&apos;t enter personal or confidential information.
      </span>
    </label>
  );
}
