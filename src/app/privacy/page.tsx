import Link from "next/link";
import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { whoWeAre } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy Policy" };

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        {whoWeAre()} makes software that licensed firearm dealers use to run their shops: an online booking page for
        transfers, arrival check-in, pickup scheduling, order updates, service orders for repairs and other work, and
        inventory. This policy explains
        what information Caliber handles, why, and the choices you have.
      </p>

      <h2>Stores and their customers</h2>
      <p>
        Caliber has two kinds of users. <b>Stores</b> are dealers and their staff. <b>Customers</b> are people who book
        a transfer with a store that uses Caliber.
      </p>
      <p>
        If you are a customer, the store you booked with decides how your information is used. Caliber handles it for
        that store, as its service provider, and only to run the service for that store.
      </p>

      <h2>What we collect</h2>
      <p><b>From customers:</b></p>
      <ul>
        <li>Your name, mobile number and, if you give one, your email address.</li>
        <li>Your order: the item&apos;s make and model, where you bought it, tracking numbers, your pickup time, and notes the store adds.</li>
        <li>For a transfer pickup, the background check&apos;s result and dates the store records, so Caliber can stop a pickup the law doesn&apos;t allow.</li>
        <li>For service work such as a repair: the item, its serial number, the work requested and done, the price, and the store&apos;s notes.</li>
        <li>Your choice about texts: whether you agreed, when, the exact wording you agreed to, and whether you later opted out.</li>
        <li>The updates we sent you and whether they were delivered.</li>
      </ul>
      <p>
        <b>From stores:</b> staff email addresses and roles; store details such as name, booking link, shipping details,
        hours and fees; the store&apos;s inventory and service records; a record of the store&apos;s acceptance of our
        Terms; and a sign-in record for each staff member: when they signed in, from what device and IP address, and
        their two-step sign-in events. The store&apos;s owners and managers can see these records in its activity log.
      </p>
      <p>
        <b>From everyone:</b> basic technical information such as IP address and browser type, used to keep the service
        secure and block spam. Spam-check records that include an IP address are kept only briefly, normally 2 days or
        less; staff sign-in records stay in the store&apos;s activity log. Caliber uses cookies only to keep staff signed
        in and to sign them out after the store&apos;s chosen idle time, and no advertising or tracking cookies.
      </p>
      <p>
        <b>What we don&apos;t collect:</b> Caliber does not ask for Social Security numbers, ID images or payment card
        numbers. Form 4473 and the store&apos;s A&amp;D bound book stay in the store&apos;s own compliance system. For a
        pickup, Caliber keeps only that the store checked ID and the 4473, and the background check&apos;s result and dates.
      </p>

      <h2>How we use it</h2>
      <ul>
        <li>To run the service for the store: bookings, arrival updates, pickup scheduling and reminders, service orders, inventory and the store&apos;s reports.</li>
        <li>To send the texts and emails you agreed to receive.</li>
        <li>To keep the service secure, prevent abuse and fix problems.</li>
        <li>To meet legal obligations.</li>
      </ul>
      <p>We do not sell personal information. We do not share it for advertising, and Caliber shows no ads.</p>

      <h2>Texts</h2>
      <p>
        Caliber texts customers only after they agree, and only about the order they booked. We never sell or share
        mobile numbers or text consent with anyone for their own marketing. You can stop texts at any time by replying
        STOP or from your order page. See our <Link href="/texting">Texting terms</Link>.
      </p>

      <h2>Who we share it with</h2>
      <ul>
        <li><b>The store you booked with.</b> Your order is part of its records.</li>
        <li>
          <b>Service providers</b> that run parts of Caliber for us, such as hosting, database, email and text
          delivery. They may use the information only to provide their service to us.
        </li>
        <li>
          <b>Legal requests.</b> We release information only when the law requires it, such as a subpoena or court
          order, or when needed to protect someone&apos;s safety. Where the law allows, we tell the affected store first.
        </li>
        <li>
          <b>A new owner.</b> If Caliber&apos;s business is sold or merged, the information moves to the new owner,
          who must keep the promises in this policy.
        </li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        Order records stay available to the store while it uses Caliber, so staff can look up past orders and export
        them. When a store closes its Caliber account, we give the store a copy of its data on request and delete it
        within 90 days, except where the law requires us to keep it. Deleted data can remain in backups for up to 30
        more days.
      </p>

      <h2>Security</h2>
      <p>
        Information is encrypted in transit and at rest. Each store&apos;s records are kept separate, staff sign in with
        their own accounts, stores can require two-step sign-in, and changes and sign-ins are logged. No system is perfectly secure. If a breach affects your
        information, we will tell the store right away and help it notify you as the law requires.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>
          <b>Customers:</b> to see, correct or delete your information, contact the store you booked with. We help
          stores answer these requests. You can turn texts off at any time.
        </li>
        <li><b>Stores:</b> export your data at any time, and contact us to close your account.</li>
      </ul>

      <h2>Children</h2>
      <p>Caliber is for adults. We do not knowingly collect information from anyone under 18.</p>

      <h2>Changes</h2>
      <p>
        If we change this policy, we will post the new version here with a new date. For significant changes, we will
        tell stores in advance.
      </p>
    </LegalPage>
  );
}
