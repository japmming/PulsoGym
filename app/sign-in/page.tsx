import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { AuthForm } from '@/components/auth-form'
import { auth } from '@/lib/auth'
import { safeInternalPath } from '@/lib/portal'

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const params = await searchParams
  const nextPath = safeInternalPath(typeof params.next === 'string' ? params.next : undefined)
  const session = await auth.api.getSession({ headers: await headers() })
  if (session?.user) redirect(nextPath)
  return <AuthForm mode="sign-in" nextPath={nextPath} />
}
