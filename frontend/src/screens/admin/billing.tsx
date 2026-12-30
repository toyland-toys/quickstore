import { Redirect } from 'expo-router';

/** Plan prices and payments, the admin's included, stay out of the phone app
 *  because of Google's and Apple's rules. These addresses lead back to the
 *  admin home there; the website's pages are in billing.web.ts. */
const ToAdminHome = () => <Redirect href="/admin" />;

export {
  ToAdminHome as Plans, ToAdminHome as Coupons, ToAdminHome as Payments,
  ToAdminHome as PaymentSettings, ToAdminHome as Revenue,
};
