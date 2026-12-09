import { CopyLink } from "@/components/CopyLink";
import { textMessageHref } from "@/lib/links";

/**
 * For staff who send a customer update themselves: copy the customer's page link, or the
 * whole update word for word (the same text Caliber sends automatically). On a phone,
 * customers who agreed to texts also get a button that opens the phone's texting app with
 * the update filled in.
 */
export function SendYourself({ label, link, message, phone, textsOk }: {
  label: string;
  link: string;
  message: string | null;
  phone: string;
  textsOk: boolean;
}) {
  return (
    <div className="row send-yourself">
      <a className="muted" href={link} target="_blank" rel="noopener noreferrer">{label}</a>
      <CopyLink url={link} showUrl={false} />
      {message && <CopyLink url={link} text={message} button="Copy message" showUrl={false} />}
      {message && textsOk && <a className="btn alt small touch-only" href={textMessageHref(phone, message)}>Text from this phone</a>}
    </div>
  );
}
