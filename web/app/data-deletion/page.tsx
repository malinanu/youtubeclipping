import type { Metadata } from "next";
import { LEGAL_CONTACT_EMAIL, LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "User Data Deletion — ClipForge",
  description: "Instructions for revoking access and deleting your data from ClipForge.",
  openGraph: {
    title: "User Data Deletion — ClipForge",
    description: "Instructions for revoking access and deleting your data from ClipForge.",
    type: "website",
    url: "/data-deletion",
  },
};

export default function DataDeletionPage() {
  return (
    <LegalPage title="User Data Deletion" currentPath="/data-deletion">
      <section>
        <h2>1. Revoke Facebook App Access</h2>
        <p>You can disconnect our Facebook integration at any time directly from Facebook:</p>
        <ul className="mt-2">
          <li>Log in to your Facebook account and open <strong>Settings &amp; privacy → Settings</strong>.</li>
          <li>Go to <strong>Security and login</strong> (or search for <strong>Business Integrations</strong>).</li>
          <li>Locate the <strong>postiz</strong> app, select it, and click <strong>Remove</strong>.</li>
        </ul>
      </section>

      <section>
        <h2>2. Disconnect Channels in Postiz</h2>
        <p>
          In your Postiz dashboard, open the connected Facebook Page or YouTube channel and remove
          the integration to immediately stop any scheduled posts and discard the stored OAuth
          token.
        </p>
      </section>

      <section>
        <h2>3. Request Full Data Deletion</h2>
        <p>
          To request permanent deletion of your account record, uploaded/rendered media, or any
          associated integration tokens from our server, send an email to{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}?subject=Data%20Deletion%20Request`}
            className="text-accent underline hover:brightness-110"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>{" "}
          with the subject <strong>Data Deletion Request</strong> and the email address or Page
          name associated with your account. We will confirm and complete deletion within 30 days.
        </p>
      </section>
    </LegalPage>
  );
}
