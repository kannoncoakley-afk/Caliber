import Link from "next/link";
import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { whoWeAre } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms of Service" };

export default function Terms() {
  return (
    <LegalPage title="Terms of Service" note="Pilot version">
      <p>
        These terms are between {whoWeAre()} and each store that uses Caliber (&quot;you&quot;), including its staff.
        By creating a store or using Caliber, you agree to them.
      </p>
      <p className="panel">
        Caliber is in a free pilot. If your store signed a written pilot agreement with Caliber, that agreement
        controls wherever it differs from these terms. Before paid plans start, we will post full Terms of Service and
        ask each store owner to accept them.
      </p>

      <h2>1. The service</h2>
      <p>
        Caliber helps stores run their shops: firearm transfers (an online booking page, arrival check-in, pickup
        scheduling, order updates to customers and a record of each order), service orders for repairs and other
        work, inventory, reports, and account security. Caliber is software. It is not a firearms dealer, it never
        handles firearms, it does not run background checks, and it does not replace the records the law requires
        you to keep.
      </p>
      <p>
        Caliber&apos;s safety checks, such as the background check rules at pickup, the bound-book reminders and the
        lost or stolen firearm steps, are aids for your staff. They rely on what your staff enter, and they don&apos;t
        replace your own judgment, your compliance system or your duty to follow the law.
      </p>

      <h2>2. Your responsibilities</h2>
      <ul>
        <li>
          You are responsible for following every law that applies to your business, including federal, state and
          local firearm laws and ATF requirements.
        </li>
        <li>
          Keep your required records, such as Forms 4473 and your acquisition and disposition records, in your own
          compliance system.
        </li>
        <li>Give access only to staff you trust, keep sign-ins private, and remove staff who leave.</li>
        <li>
          Text customers only through Caliber&apos;s opt-in process, and record a customer&apos;s consent only when
          they actually gave it.
        </li>
        <li>Use Caliber only for lawful purposes.</li>
      </ul>

      <h2>3. Your data</h2>
      <p>
        Your store owns its data, including your customers&apos; information. You can export it at any time, including
        after you stop using Caliber. We use your data only to provide the service to you and keep it working, as our{" "}
        <Link href="/privacy">Privacy Policy</Link> describes. We do not sell it or use it for advertising.
      </p>

      <h2>4. Customer texts</h2>
      <p>
        Caliber texts your customers only after they opt in, and stops when they opt out. Texts never name firearms,
        because phone carriers block that content. Carriers may delay, filter or refuse texts, so Caliber also sends
        updates by email when a customer gives one.
      </p>

      <h2>5. The pilot</h2>
      <p>
        The pilot is free. We may add, change or remove features as we learn from stores, and we may pause or end the
        pilot with reasonable notice. You may stop using Caliber at any time.
      </p>

      <h2>6. No warranty</h2>
      <p>
        During the pilot, Caliber is provided &quot;as is&quot; and &quot;as available&quot;. To the extent the law
        allows, we make no warranties of any kind, including that the service will be uninterrupted or error-free.
      </p>

      <h2>7. Limit of liability</h2>
      <p>
        To the extent the law allows, Caliber is not liable for indirect, incidental, special or consequential damages,
        or for lost profits, revenue or data. Our total liability for all claims related to the service is limited to
        the greater of $100 or the amount you paid Caliber in the 12 months before the claim.
      </p>

      <h2>8. Ending your use</h2>
      <p>
        You may stop using Caliber at any time. We may suspend or close an account that breaks these terms or puts
        others at risk. When an account closes, we give you an export of your data on request and delete it as our
        Privacy Policy describes.
      </p>

      <h2>9. Changes to these terms</h2>
      <p>
        We may update these terms. We will post the new version here, and for significant changes we will ask each
        store owner to accept the new version.
      </p>

      <h2>10. Governing law</h2>
      <p>Iowa law governs these terms. Disputes will be handled in the state or federal courts located in Iowa.</p>
    </LegalPage>
  );
}
