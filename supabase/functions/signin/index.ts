// @ts-nocheck
// User signin via edge function
// POST /functions/v1/signin
// Body: { "email": "user@example.com", "password": "password" }
// Response: { "access_token": "...", "refresh_token": "...", "user": {...} }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders() })
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
    const body = await req.json()
    const { email, password } = body

    if (!email || !password) {
      return new Response(JSON.stringify({ error: 'Email and password are required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Sign in with password
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    })

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Check verification status
    const userMetadata = data.user?.user_metadata || {}
    const needsEmailVerification = !data.user?.email_confirmed_at
    const needsPhoneVerification = !userMetadata.is_phone_number_verified
    const needsOnboarding = !userMetadata.onboarding_completed
    // Prompt for plan selection on login if onboarding is complete but no active subscription exists
    // Users can skip this once and won't be prompted again on future logins
    const needsPlanSelection = userMetadata.onboarding_completed && !userMetadata.subscription_id && !userMetadata.plan_skipped

    // Always return session with verification flags - let client decide routing
    return new Response(JSON.stringify({
      session: {
        access_token: data.session?.access_token,
        refresh_token: data.session?.refresh_token,
        expires_at: data.session?.expires_at,
        token_type: data.session?.token_type,
        user: data.user
      },
      needsEmailVerification,
      needsPhoneVerification,
      needsOnboarding,
      needsPlanSelection
    }), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })


  } catch (e) {
    console.error('signin error:', e)
    const message = e instanceof Error ? e.message : 'Unknown error'
    return new Response(JSON.stringify({ error: 'Internal error', details: message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }
})