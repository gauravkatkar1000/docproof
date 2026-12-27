"use client"; // how many follow-ups a chat has left, and what to do when there are none

const MAX = 3; // the server enforces it (app/conversation.py)

const newChatButton = "rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-40";

type Props = { left: number; started: boolean; busy: boolean; onNewChat: () => void };

export function FollowupCounter({ left, started, busy, onNewChat }: Props) {
  return (
    <div className="mb-2 flex items-center gap-3 text-sm">
      <p className="flex items-center gap-2" aria-live="polite">
        <span className="flex gap-1" aria-hidden>
          {Array.from({ length: MAX }, (_, i) => (
            <span key={i} className={`h-2.5 w-2.5 rounded-full ${i < left ? "bg-accent" : "bg-line"}`} />
          ))}
        </span>
        <span className={left === 1 ? "font-medium text-amber-600" : ""}>
          {left} of {MAX} follow-ups left
        </span>
      </p>
      {started && (
        <button type="button" onClick={onNewChat} disabled={busy} className={`${newChatButton} ml-auto border border-line`}>
          New chat
        </button>
      )}
    </div>
  );
}

// Takes the question box's place, so there is nothing to type into that can't be sent
export function ChatFull({ onNewChat }: { onNewChat: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-line bg-surface p-4 text-center">
      <p className="font-medium">This chat is complete</p>
      <p className="text-sm text-muted">You&apos;ve used all {MAX} follow-up questions.</p>
      <button type="button" onClick={onNewChat} className={`${newChatButton} bg-accent text-white`}>
        Start new chat
      </button>
    </div>
  );
}
