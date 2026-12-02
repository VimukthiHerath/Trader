import { Navigate, Route, Routes } from 'react-router-dom'
import { Spinner } from '@/components/ui/primitives.tsx'
import { Layout } from '@/components/Layout.tsx'
import { useApp } from '@/lib/app.tsx'
import { LoginPage } from '@/pages/Login.tsx'
import { ShipmentsPage } from '@/pages/Shipments.tsx'
import { NewShipmentPage } from '@/pages/NewShipment.tsx'
import { ReadingPage } from '@/pages/Reading.tsx'
import { ReviewPage } from '@/pages/Review.tsx'
import { SettingsPage } from '@/pages/Settings.tsx'

export function App() {
  const { signedIn, booting } = useApp()
  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner className="h-5 w-5" />
      </div>
    )
  }
  if (!signedIn) return <LoginPage />
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<ShipmentsPage />} />
        <Route path="/new" element={<NewShipmentPage />} />
        <Route path="/shipments/:id/reading" element={<ReadingPage />} />
        <Route path="/shipments/:id" element={<ReviewPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  )
}
