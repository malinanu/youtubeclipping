import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL_CONTACT_EMAIL, LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Terms of Service — ClipForge",
  description: "Terms of Service for ClipForge and connected social publishing integrations.",
  openGraph: {
    title: "Terms of Service — ClipForge",
    description: "Terms of Service for ClipForge and connected social publishing integrations.",
    type: "website",
    url: "/terms",
  },
};

export default function TermsOfServicePage() {
  return (
    <LegalPage title="Terms of Service" currentPath="/terms">
      <section>
        <h2>1. Acceptance of Terms</h2>
        <p>
          By accessing or using ClipForge and its connected Postiz social publishing integration
          (the &ldquo;Service&rdquo;), you agree to be bound by these Terms of Service. If you do
          not agree, do not use the Service.
        </p>
      </section>

      <section>
        <h2>2. Permitted Use &amp; Content Responsibility</h2>
        <ul>
          <li>
            You are solely responsible for all videos, captions, titles, and other content you
            import, generate, or publish through the Service.
          </li>
          <li>
            You represent that you own or have all necessary rights, licenses, and permissions to
            clip and publish the media you submit to connected platforms.
          </li>
          <li>
            You agree not to use the Service to publish unlawful, infringing, deceptive, or spam
            content, or to violate the terms of any connected third-party platform.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. Third-Party Platforms</h2>
        <p>
          The Service integrates with third-party APIs including Meta (Facebook) and Google
          (YouTube). Your use of those platforms remains subject to their respective terms of
          service and developer policies. We are not responsible for outages, rate limits, quota
          changes, or policy actions taken by third-party platforms.
        </p>
      </section>

      <section>
        <h2>4. Privacy &amp; Data Deletion</h2>
        <p>
          Your use of the Service is also governed by our{" "}
          <Link href="/privacy" className="text-accent underline hover:brightness-110">
            Privacy Policy
          </Link>{" "}
          and{" "}
          <Link href="/data-deletion" className="text-accent underline hover:brightness-110">
            User Data Deletion
          </Link>{" "}
          policy.
        </p>
      </section>

      <section>
        <h2>5. Disclaimer &amp; Limitation of Liability</h2>
        <p>
          The Service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without
          warranties of any kind, express or implied. To the maximum extent permitted by law, the
          operator shall not be liable for any indirect, incidental, or consequential damages,
          including lost data, failed scheduled posts, or account restrictions on third-party
          platforms.
        </p>
      </section>

      <section>
        <h2>6. Contact</h2>
        <p>
          For questions regarding these Terms, contact{" "}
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
