// @ts-nocheck
// WebAuthn registration endpoint
// GET: Generate registration options
// POST: Verify and store credential

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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

// Verify WebAuthn credential (simplified, in production use proper library)
async function verifyCredential(challenge: string, credential: any, expectedOrigin: string): Promise<boolean> {
  // This is a basic verification; in production, use @simplewebauthn/server
  try {
    const clientDataJSON = JSON.parse(new TextDecoder().decode(base64URLDecode(credential.response.clientDataJSON)))
    if (clientDataJSON.challenge !== challenge) return false
    if (clientDataJSON.origin !== expectedOrigin) return false
    // Additional checks would be needed for signature verification
    return true
  } catch {
    return false
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders() })
  }

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE)
  const token = authHeader.replace('Bearer ', '')
  const { data: { user }, error: authError } = await supabase.auth.getUser(token)

  if (authError || !user) {
    return new Response(JSON.stringify({ error: 'Invalid token' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  const origin = req.headers.get('origin') || req.headers.get('referer') || 'http://localhost:5173'
  let rpId = new URL(origin).hostname
  if (rpId === '127.0.0.1') rpId = 'localhost' // WebAuthn requires 'localhost' for local development

  if (req.method === 'GET') {
    // Generate registration options
    const challenge = generateChallenge()
    const userId = user.id

    // Store challenge in user metadata
    const { error: updateError } = await supabase.auth.admin.updateUserById(userId, {
      user_metadata: {
        ...user.user_metadata,
        webauthn_challenge: challenge
      }
    })

    if (updateError) {
      console.error('Failed to store challenge:', updateError)
      return new Response(JSON.stringify({ error: 'Failed to generate challenge' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    const options = {
      challenge: challenge,
      rp: {
        name: 'WiseCare',
        id: rpId
      },
      user: {
        id: new TextEncoder().encode(userId),
        name: user.email!,
        displayName: `${user.user_metadata?.first_name || ''} ${user.user_metadata?.last_name || ''}`.trim() || user.email!
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' }, // ES256
        { alg: -257, type: 'public-key' } // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        requireResidentKey: false,
        userVerification: 'preferred'
      },
      timeout: 60000,
      attestation: 'direct'
    }

    return new Response(JSON.stringify(options), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  if (req.method === 'POST') {
    // Verify and store credential
    const body = await req.json()
    const credential = body.credential

    if (!credential) {
      return new Response(JSON.stringify({ error: 'Credential required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Get stored challenge
    const storedChallenge = user.user_metadata?.webauthn_challenge
    if (!storedChallenge) {
      return new Response(JSON.stringify({ error: 'No challenge found' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Verify credential
    const isValid = await verifyCredential(storedChallenge, credential, origin)
    if (!isValid) {
      return new Response(JSON.stringify({ error: 'Invalid credential' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Store credential
    const { error: insertError } = await supabase
      .from('user_webauthn_credentials')
      .insert({
        user_id: user.id,
        credential_id: credential.id,
        public_key: credential.response.publicKey,
        counter: 0,
        transports: credential.response.transports || []
      })

    if (insertError) {
      console.error('Failed to store credential:', insertError)
      return new Response(JSON.stringify({ error: 'Failed to store credential' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    // Clear challenge
    await supabase.auth.admin.updateUserById(user.id, {
      user_metadata: {
        ...user.user_metadata,
        webauthn_challenge: null
      }
    })

    return new Response(JSON.stringify({ success: true }), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }

  return new Response(JSON.stringify({ error: 'Method not allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() }
  })
})