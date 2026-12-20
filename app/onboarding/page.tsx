import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import GymProfileForm from '@/components/gym-profile-form'
import { getGymProfile } from '@/app/actions/gym-profile'
import { auth } from '@/lib/auth'

export default async function OnboardingPage() {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user) redirect('/sign-in')

  const profile = await getGymProfile()
  if (profile) redirect('/')

  return <GymProfileForm profile={null} mode="onboarding" />
}
