import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAuthStore } from './store/auth'
import { supabase } from './lib/supabase'
import Login from './pages/auth/Login'
import Signup from './pages/auth/Signup'
import VerifyOTP from './pages/auth/VerifyOTP'
import AddPhoneNumber from './pages/auth/AddPhoneNumber'
import VerifyPhoneOTP from './pages/auth/VerifyPhoneOTP'
import ForgotPassword from './pages/auth/ForgotPassword'
import ResetPassword from './pages/auth/ResetPassword'
import VerifyResetOTP from './pages/auth/VerifyResetOTP'
import GettingStarted from './pages/GettingStarted'
import Onboarding from './pages/Onboarding'
import PlanSelection from './pages/PlanSelection'
import Dashboard from './pages/Dashboard'
import Profile from './pages/Profile'
import Dependents from './pages/Dependents'
import CheckoutSuccess from './pages/CheckoutSuccess'
import Billing from './pages/Billing'
import FileUpload from './pages/FileUpload'
import WebAuthnRegister from './pages/WebAuthnRegister'

const queryClient = new QueryClient()

function App() {
  const { user, setUser } = useAuthStore()

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null)
    })

    return () => subscription.unsubscribe()
  }, [setUser])

  // Check if user needs to complete onboarding or verify phone
  const needsOnboarding = user && !user.user_metadata?.onboarding_completed
  const needsPhoneVerification = user && !user.user_metadata?.is_phone_number_verified
  const needsEmailVerification = user && !user.email_confirmed_at
  const needsPlanSelection = user && user.user_metadata?.onboarding_completed && !user.user_metadata?.subscription_id && !user.user_metadata?.plan_skipped

  // Determine default route based on verification status
  let defaultRoute = '/dashboard'
  if (needsEmailVerification) {
    defaultRoute = '/verify-otp'
  } else if (needsPhoneVerification) {
    defaultRoute = '/add-phone-number'
  } else if (needsOnboarding) {
    defaultRoute = '/onboarding'
  } else if (needsPlanSelection) {
    defaultRoute = '/plans'
  }

  // Debug logging (remove in production)
  console.log('App routing debug:', {
    hasUser: !!user,
    needsEmailVerification,
    needsPhoneVerification,
    needsOnboarding,
    needsPlanSelection,
    isEmailVerified: !!user?.email_confirmed_at,
    isPhoneVerified: user?.user_metadata?.is_phone_number_verified,
    isOnboarded: user?.user_metadata?.onboarding_completed,
    hasPlanSelected: user?.user_metadata?.plan_selected,
    defaultRoute
  })

  if (user === null) {
    return (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<GettingStarted />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/verify-otp" element={<VerifyOTP />} />
            <Route path="/add-phone-number" element={<AddPhoneNumber />} />
            <Route path="/verify-phone-otp" element={<VerifyPhoneOTP />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/verify-reset-otp" element={<VerifyResetOTP />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </BrowserRouter>
      </QueryClientProvider>
    )
  }

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          {/* Phone verification routes - accessible even when logged in */}
          <Route path="/add-phone-number" element={<AddPhoneNumber />} />
          <Route path="/verify-phone-otp" element={<VerifyPhoneOTP />} />
          
          {/* Onboarding and other routes */}
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="/plans" element={<PlanSelection />} />
          <Route path="/dashboard" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <Dashboard />} />
          <Route path="/profile" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <Profile />} />
          <Route path="/dependents" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <Dependents />} />
          <Route path="/billing" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <Billing />} />
          <Route path="/upload" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <FileUpload />} />
          <Route path="/checkout-success" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <CheckoutSuccess />} />
          <Route path="/register-webauthn" element={(needsOnboarding || needsPlanSelection) ? <Navigate to={needsOnboarding ? "/onboarding" : "/plans"} /> : <WebAuthnRegister />} />
          <Route path="*" element={<Navigate to={defaultRoute} />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App