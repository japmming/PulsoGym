import { redirect } from 'next/navigation'
import GymProfileForm from '@/components/gym-profile-form'
import { getGymProfile } from '@/app/actions/gym-profile'
import { resolveDashboardAccess } from '@/lib/dashboard-access'

export default async function ConfiguracionPage() {
  await resolveDashboardAccess('settings.manage')
  const profile = await getGymProfile()
  if (!profile) redirect('/onboarding')

  return <GymProfileForm profile={profile} mode="settings" />
}
