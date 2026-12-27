// What the admin can do, why it isn't open to everyone, and an email asking for it

const EMAIL = "gauravkatkar1000@gmail.com";
const SUBJECT = "DocProof admin access request";
const BODY = `Hi Gaurav,

I have been exploring DocProof and would like to request admin access to evaluate its project setup, document management and evaluation features.

Name:
Company / Role:
Purpose of access:

I look forward to hearing from you.

Best regards,`;
// Gmail's compose page, so the draft opens in the browser rather than a mail app
const COMPOSE = `https://mail.google.com/mail/?view=cm&fs=1&to=${EMAIL}&su=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(BODY)}`;

/** The Gmail app's own link on a phone or tablet, or null on a computer. */
function appLink(agent: string, touchPoints: number) {
  const su = encodeURIComponent(SUBJECT);
  const body = encodeURIComponent(BODY);
  // Android sends people without Gmail to the Play Store
  if (/Android/i.test(agent))
    return `intent:${EMAIL}?subject=${su}&body=${body}#Intent;scheme=mailto;package=com.google.android.gm;end`;
  // iPads call themselves Macintosh, but only they have a touch screen
  if (/iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && touchPoints > 1))
    return `googlegmail:///co?to=${EMAIL}&subject=${su}&body=${body}`;
  return null;
}

function openInApp(event: React.MouseEvent) {
  const link = appLink(navigator.userAgent, navigator.maxTouchPoints);
  if (!link) return; // a computer follows the link to Gmail in a new tab
  event.preventDefault();
  window.location.href = link;
}

export default function AdminAccess() {
  return (
    <section aria-labelledby="admin-access" className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-4">
      <h3 id="admin-access" className="font-semibold">
        Want admin access?
      </h3>
      <p className="text-sm">With it you can:</p>
      <ul className="list-disc pl-5 text-sm">
        <li>Create projects, and upload or delete documents</li>
        <li>Save a project&apos;s instructions for everyone</li>
        <li>Edit test cases and run evals</li>
      </ul>
      <p className="text-sm text-muted">
        It isn&apos;t open to everyone: this demo runs on free AI and database quotas, and one upload, eval run or
        deletion affects what every other visitor sees.
      </p>
      <a href={COMPOSE} target="_blank" rel="noreferrer" onClick={openInApp} className="tap self-start rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
        Request admin access
      </a>
      <p className="text-xs text-muted">
        Opens a Gmail draft you can edit before sending: a new tab on a computer, the Gmail app on a phone. No Gmail?{" "}
        <a href={`mailto:${EMAIL}?subject=${encodeURIComponent(SUBJECT)}`} className="underline">
          {EMAIL}
        </a>
      </p>
    </section>
  );
}
