// One line: what is kept for the admin, and an email asking for it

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
    <p className="text-xs text-muted">
      Uploads and evals are admin-only.{" "}
      <a href={COMPOSE} target="_blank" rel="noreferrer" onClick={openInApp} className="tap underline">
        Request admin access
      </a>{" "}
      or{" "}
      <a href={`mailto:${EMAIL}?subject=${encodeURIComponent(SUBJECT)}`} className="tap underline">
        email
      </a>
    </p>
  );
}
