// @ts-nocheck
// WebAuthn authentication endpoint
// GET: Generate assertion options
// POST: Verify assertion and return JWT

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const JWT_SECRET = Deno.env.get('SUPABASE_JWT_SECRET')! // Need to add this env var

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
  }
}

// Generate random challenge
function generateChallenge(): string {
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  return btoa(String.fromCharCode(...challenge)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

// Base64URL decode
function base64URLDecode(str: string): Uint8Array {
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

// Create JWT (simplified)
async function createJWT(payload: any): Promise<string> {
  const header = { alg: 'HS256', typ: 'JWT' }
  const now = Math.floor(Date.now() / 1000)
  const jwtPayload = {
    ...payload,
    iat: now,
    exp: now + 3600 // 1 hour
  }

  const encoder = new TextEncoder()
  const headerB64 = btoa(JSON.stringify(header)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
  const payloadB64 = btoa(JSON.stringify(jwtPayload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')

  const message = `${headerB64}.${payloadB64}`
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(signature))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')

  return `${message}.${sigB64}`
}

// Verify WebAuthn assertion (simplified)
async function verifyAssertion(challenge: string, assertion: any, storedCredential: any, expectedOrigin: string): Promise<boolean> {
  // This is a basic verification; in production use proper library
  try {
    const clientDataJSON = JSON.parse(new TextDecoder().decode(base64URLDecode(assertion.response.clientDataJSON)))
    if (clientDataJSON.challenge !== challenge) return false
    if (clientDataJSON.origin !== expectedOrigin) return false
    // Additional signature verification would be needed
    return true
  } catch {
    return false
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders() })
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE)
  const origin = req.headers.get('origin') || req.headers.get('referer') || 'http://localhost:3000'
  let rpId = new URL(origin).hostname
  if (rpId === '127.0.0.1') rpId = 'localhost' // WebAuthn requires 'localhost' for local development

  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/options')) {
    // Generate assertion options
    const body = await req.json()
    const email = body.email

    if (!email) {
      return new Response(JSON.stringify({ error: 'Email required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Find user
    const { data: users, error: userError } = await supabase.auth.admin.listUsers()
    if (userError) throw userError
    const user = users.users.find(u => u.email?.toLowerCase() === email.toLowerCase())
    if (!user) {
      return new Response(JSON.stringify({ error: 'User not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Get user's WebAuthn credentials
    const { data: credentials, error: credError } = await supabase
      .from('user_webauthn_credentials')
      .select('credential_id')
      .eq('user_id', user.id)

    if (credError || !credentials.length) {
      return new Response(JSON.stringify({ error: 'No WebAuthn credentials found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    const challenge = generateChallenge()

    // Store challenge temporarily (in a simple way; in production use Redis or similar)
    // For now, store in a temp table or user metadata
    await supabase.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...user.user_metadata,
        webauthn_auth_challenge: challenge
      }
    })

    const options = {
      challenge: challenge,
      allowCredentials: credentials.map(cred => ({
        id: base64URLDecode(cred.credential_id),
        type: 'public-key'
      })),
      userVerification: 'preferred',
      timeout: 60000,
      rpId: rpId
    }

    return new Response(JSON.stringify(options), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  if (req.method === 'POST' && !new URL(req.url).pathname.endsWith('/options')) {
    // Verify assertion
    const body = await req.json()
    const email = body.email
    const assertion = body.assertion

    if (!email || !assertion) {
      return new Response(JSON.stringify({ error: 'Email and assertion required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Find user
    const { data: users, error: userError } = await supabase.auth.admin.listUsers()
    if (userError) throw userError
    const user = users.users.find(u => u.email?.toLowerCase() === email.toLowerCase())
    if (!user) {
      return new Response(JSON.stringify({ error: 'User not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Get stored challenge
    const storedChallenge = user.user_metadata?.webauthn_auth_challenge
    if (!storedChallenge) {
      return new Response(JSON.stringify({ error: 'No challenge found' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Get credential
    const { data: credentials, error: credError } = await supabase
      .from('user_webauthn_credentials')
      .select('*')
      .eq('user_id', user.id)
      .eq('credential_id', assertion.id)

    if (credError || !credentials.length) {
      return new Response(JSON.stringify({ error: 'Credential not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    const storedCredential = credentials[0]

    // Verify assertion
    const isValid = await verifyAssertion(storedChallenge, assertion, storedCredential, origin)
    if (!isValid) {
      return new Response(JSON.stringify({ error: 'Invalid assertion' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Clear challenge
    await supabase.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...user.user_metadata,
        webauthn_auth_challenge: null
      }
    })

    // Create JWT
    const jwt = await createJWT({
      sub: user.id,
      email: user.email,
      aud: 'authenticated',
      role: 'authenticated'
    })

    return new Response(JSON.stringify({ access_token: jwt, user: { id: user.id, email: user.email } }), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  return new Response(JSON.stringify({ error: 'Method not allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() }
  })
})