"use client"; // asked once per browser, before the first question

export const CONSENT_KEY = "consent";

export default function Consent({ onAgree }: { onAgree: () => void }) {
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
        I understand my questions and answers are saved, can be read by the site owner, and are sent to
        AI providers (Google, Groq, Cohere). I won&apos;t enter personal or confidential information.
      </span>
    </label>
  );
}
