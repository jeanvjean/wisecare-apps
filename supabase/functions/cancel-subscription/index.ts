// @ts-nocheck
// Cancels the user's current active subscription in Chargebee
// POST /functions/v1/cancel-subscription
// Headers:
//   Authorization: Bearer <user_access_token>
//   apikey: <anon key>
// Body (optional):
// {
//   "subscription_id": "sub_xxx"  // optional, if not provided, finds current active
// }
//
// Response 200:
// {
//   "subscription": {
//     "id": "sub_xxx",
//     "status": "cancelled"
//   }
// }

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const CHARGEBEE_SITE = Deno.env.get('CHARGEBEE_SITE') || 'enyata-test'
const CHARGEBEE_API_KEY = Deno.env.get('CHARGEBEE_API_KEY') || 'test_WDOffoOLVp4VmsweeaBcdSlcureDbvGoAF'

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
    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.replace(/^Bearer\s+/i, '').trim()
    if (!token) {
      return new Response(JSON.stringify({ error: 'Missing Authorization bearer token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE)
    const { data: userData, error: userErr } = await admin.auth.getUser(token)
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid or expired token', details: userErr?.message }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }
    const userId = userData.user.id as string

    let body = {}
    try {
      body = await req.json()
    } catch {
      // Ignore if body is empty
    }
    let subId = body?.subscription_id?.trim()

    // If no subId provided, find current active subscription
    if (!subId) {
      const listUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions?customer_id[is]=${encodeURIComponent(userId)}&status[is]=active&limit=1`
      const listRes = await fetch(listUrl, {
        method: 'GET',
        headers: {
          'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
          'Accept': 'application/json'
        }
      })
      if (!listRes.ok) {
        const text = await listRes.text()
        return new Response(JSON.stringify({
          error: 'Failed to find active subscription',
          upstream_status: listRes.status,
          upstream_body: tryParse(text)
        }), {
          status: 502,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() }
        })
      }
      const listPayload = await listRes.json()
      const first = (listPayload.list || [])[0]
      if (!first || !first.subscription) {
        return new Response(JSON.stringify({ error: 'No active subscription found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() }
        })
      }
      subId = first.subscription.id
    }

    // Cancel the subscription - Use the regular cancel endpoint
    const cancelUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions/${encodeURIComponent(subId)}/cancel`

    // For Product Catalog 2.0, try different parameter formats
    const params = new URLSearchParams()
    
    // Try different cancel option formats that work with PC2
    params.set('cancel_option', 'end_of_term') // lowercase
    // Alternative: params.set('cancel_option', 'END_OF_TERM') // uppercase
    
    console.log('Chargebee PC2 cancel request →', {
      path: `/api/v2/subscriptions/${subId}/cancel`,
      method: 'POST',
      params: { cancel_option: 'end_of_term' }
    })

    const cancelRes = await fetch(cancelUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
        'Accept': 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        // Add PC2 specific header if needed
        'Chargebee-Version': '2022-10-10'
      },
      body: params
    })

    console.log('Chargebee cancel response ←', cancelRes.status)

    if (!cancelRes.ok) {
      const text = await cancelRes.text()
      const errorBody = tryParse(text)
      
      // Log the specific error for debugging
      console.error('Chargebee cancellation error:', errorBody)
      
      return new Response(JSON.stringify({
        error: 'Cancellation failed',
        upstream_status: cancelRes.status,
        upstream_body: errorBody
      }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', ...corsHeaders() }
      })
    }

    const cancelPayload = await cancelRes.json()
    const cancelledSub = cancelPayload.subscription

    // Update local DB to reflect Chargebee status
    const newLocalStatus = cancelledSub?.status || 'non_renewing'

    let newPeriodEnd: string | null = null
    const termEnd = cancelledSub?.current_term_end
    if (typeof termEnd === 'number') {
      newPeriodEnd = new Date(termEnd * 1000).toISOString()
    }

    const updatePayload: Record<string, any> = { status: newLocalStatus }
    if (newPeriodEnd) {
      updatePayload.current_period_end = newPeriodEnd
    }

    const { error: dbErr } = await admin
      .from('subscriptions')
      .update(updatePayload)
      .eq('chargebee_subscription_id', subId)

    if (dbErr) {
      console.error('DB update error:', dbErr)
    }

    return new Response(JSON.stringify({ 
      subscription: cancelledSub,
      message: 'Subscription cancelled successfully'
    }), {
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unknown error'
    return new Response(JSON.stringify({ error: 'Internal error', details: message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() }
    })
  }
})

function tryParse(text: string) {
  try { return JSON.parse(text) } catch { return text }
}