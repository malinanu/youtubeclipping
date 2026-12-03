import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONTACT_EMAIL, LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy — ClipForge",
  description: "Privacy Policy for ClipForge and connected social publishing integrations.",
  openGraph: {
    title: "Privacy Policy — ClipForge",
    description: "Privacy Policy for ClipForge and connected social publishing integrations.",
    type: "website",
    url: "/privacy",
  },
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPage title="Privacy Policy" currentPath="/privacy">
      <section>
        <h2>1. Overview</h2>
        <p>
          ClipForge is a self-hosted video clipping and social publishing application. When you
          connect social media accounts (such as Facebook Pages or YouTube channels) through our
          bundled Postiz publishing service, this Privacy Policy explains what information is
          accessed, how it is used, and how you can remove it.
        </p>
      </section>

      <section>
        <h2>2. Information We Process</h2>
        <ul>
          <li>
            <strong>Account details:</strong> Email address and authentication credentials used to
            sign in to your ClipForge or Postiz workspace.
          </li>
          <li>
            <strong>Connected social platform data:</strong> OAuth access tokens, Page or channel
            identifiers, and basic profile/Page names returned by Meta (Facebook) or Google
            (YouTube) when you authorize publishing.
          </li>
          <li>
            <strong>Media &amp; post content:</strong> Videos, transcripts, captions, titles,
            descriptions, and scheduled publish times you choose to upload or create.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. How We Use Information</h2>
        <ul>
          <li>To render video clips and publish posts or schedules you explicitly initiate.</li>
          <li>To display connected Facebook Pages and YouTube channels inside the publishing UI.</li>
          <li>To maintain session security and troubleshoot failed uploads or API errors.</li>
        </ul>
        <p className="mt-2">
          We do not sell, rent, or trade your personal data or social media tokens to third parties.
          Data is transmitted only to the third-party platforms you explicitly connect (such as
          Meta Platforms, Inc. and Google LLC) in order to publish your content.
        </p>
      </section>

      <section>
        <h2>4. Data Storage &amp; Security</h2>
        <p>
          All application data, rendered media, and OAuth tokens are stored on the operator&apos;s
          self-hosted server infrastructure and protected via HTTPS/TLS in transit and access
          controls at rest.
        </p>
      </section>

      <section>
        <h2>5. Data Retention &amp; Deletion</h2>
        <p>
          We retain your data only as long as needed to operate your connected publishing
          workflows. You can revoke access or request deletion of all stored data at any time by
          following our{" "}
          <Link href="/data-deletion" className="text-accent underline hover:brightness-110">
            User Data Deletion instructions
          </Link>
          .
        </p>
      </section>

      <section>
        <h2>6. Contact</h2>
        <p>
          If you have any questions about this Privacy Policy, contact{" "}
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-accent underline hover:brightness-110"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </LegalPage>
  );
}
