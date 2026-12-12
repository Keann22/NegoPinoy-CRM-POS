import { redirect } from 'next/navigation';

/** Redirects the old Tasks → Ready to Pick URL into Priority List → Ready to pick. */
export default function ReadyToPickRedirectPage() {
  redirect('/dashboard/priority?tab=ready_to_pick');
}
