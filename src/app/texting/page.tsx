import Link from "next/link";
import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = { title: "Texting terms" };

export default function Texting() {
  return (
    <LegalPage title="Texting terms">
      <p>
        Stores that use Caliber can send order updates by text to customers who ask for them. These terms apply to
        those texts.
      </p>

      <h2>What you&apos;ll get</h2>
      <p>
        Texts about your order with the store. For a transfer: a booking confirmation, when it arrives, your pickup
        time, and reminders to pick it up. For service work such as a repair: when the store checks it in, when
        it&apos;s ready, and reminders to pick it up. No marketing or promotions.
      </p>

      <h2>Who sends them</h2>
      <p>The store you booked with sends the texts using Caliber&apos;s service. Each text starts with the store&apos;s name.</p>

      <h2>How often</h2>
      <p>Message frequency varies, usually 3 to 5 texts per order.</p>

      <h2>Cost</h2>
      <p>Message and data rates may apply, depending on your mobile plan.</p>

      <h2>How to stop</h2>
      <p>
        Reply STOP to any text. You&apos;ll get one text confirming you&apos;re opted out, and no more after that. You
        can also turn texts off on your order page. To start again, reply START, or turn texts back on from your order
        page.
      </p>

      <h2>Help</h2>
      <p>Reply HELP to any text for help, or contact the store you booked with.</p>

      <h2>Not required</h2>
      <p>You don&apos;t have to agree to texts to book a transfer or leave an item for service. You can get updates by email instead.</p>

      <h2>Carriers</h2>
      <p>Mobile carriers are not liable for delayed or undelivered messages.</p>

      <h2>Privacy</h2>
      <p>
        We never sell or share your mobile number or your consent to texts with anyone for their own marketing. See our{" "}
        <Link href="/privacy">Privacy Policy</Link>.
      </p>
    </LegalPage>
  );
}
