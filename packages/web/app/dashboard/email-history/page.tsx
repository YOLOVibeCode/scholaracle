import { redirect } from 'next/navigation';

/**
 * The old Email History page. Every email, text and app notification sent to an adult is now
 * on Messages; bookmarks and old links land there.
 */
export default function EmailHistoryRedirect(): never {
  redirect('/dashboard/messages');
}
