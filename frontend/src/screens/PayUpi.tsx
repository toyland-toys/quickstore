import { Redirect } from 'expo-router';

/** Plans are paid for on the website only (PayUpi.web.tsx). The phone app
 *  needs a page at this address, so it leads to the seller's plan. */
export default function PayUpi() {
  return <Redirect href="/plans-billing" />;
}
