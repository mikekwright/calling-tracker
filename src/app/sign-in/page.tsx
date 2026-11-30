import type { Metadata } from 'next';
import { SignIn } from './sign-in';

export const metadata: Metadata = { title: 'Sign in · Calling Tracker' };

type Props = { searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

/** An invite link is /sign-in?invite=<code>; the code is handed to the form to fill in. */
export default async function Page({ searchParams }: Props) {
  const { invite } = await searchParams;
  return <SignIn invite={typeof invite === 'string' ? invite.slice(0, 200) : ''} />;
}
