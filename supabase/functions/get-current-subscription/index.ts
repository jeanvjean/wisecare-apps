// @ts-nocheck
// Returns the user's current Chargebee subscription summary with plan (item price) details
// Query: GET ?customerId={supabase_user_id}
//
// Response:
// {
//   "subscription_id": "xxxx",
//   "status": "active",
//   "current_period_start": "2025-09-01T00:00:00.000Z",
//   "current_period_end": "2025-10-01T00:00:00.000Z",
//   "item_price_id": "plan_monthly_001",
//   "plan_name": "Gold Plan Monthly",
//   "price": 29.99,
//   "currency": "USD",
//   "billing_period": 1,
//   "billing_period_unit": "month"
// }

const CHARGEBEE_SITE = Deno.env.get('CHARGEBEE_SITE') || 'enyata-test'
const CHARGEBEE_API_KEY = Deno.env.get('CHARGEBEE_API_KEY') || 'test_WDOffoOLVp4VmsweeaBcdSlcureDbvGoAF'

Deno.serve(async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
      }
    })
  }

  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    })
  }

  try {
    const url = new URL(req.url)
    const customerIdParam = url.searchParams.get('customerId') || url.searchParams.get('userId')
    const emailParam = url.searchParams.get('email')
    if (!customerIdParam && !emailParam) {
      return new Response(JSON.stringify({
        error: 'Missing parameter',
        details: 'Provide customerId (preferred) or email'
      }), {
        status: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    // 1) Try by Chargebee customer_id first (descending by created_at)
    let first: any = null

    if (customerIdParam) {
      const listUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions?customer_id[is]=${encodeURIComponent(customerIdParam)}&sort_by[desc]=created_at&limit=1`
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
          error: 'Upstream error (list subscriptions by customer_id)',
          upstream_status: listRes.status,
          upstream_body: tryParse(text)
        }), {
          status: 502,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          }
        })
      }
      const listPayload = await listRes.json()
      first = (listPayload.list || [])[0]
    }

    // 1b) Fallback by email → find customer then list subscriptions
    if ((!first || !first.subscription) && emailParam) {
      // find customer by email
      const findCustUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/customers?email[is]=${encodeURIComponent(emailParam)}&limit=1`
      const custRes = await fetch(findCustUrl, {
        method: 'GET',
        headers: {
          'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
          'Accept': 'application/json'
        }
      })
      if (!custRes.ok) {
        const text = await custRes.text()
        return new Response(JSON.stringify({
          error: 'Upstream error (find customer by email)',
          upstream_status: custRes.status,
          upstream_body: tryParse(text)
        }), {
          status: 502,
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
          }
        })
      }
      const custPayload = await custRes.json()
      const customerIdFound = (custPayload.list || [])[0]?.customer?.id

      if (customerIdFound) {
        const listUrlByEmail = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions?customer_id[is]=${encodeURIComponent(customerIdFound)}&sort_by[desc]=created_at&limit=1`
        const listRes2 = await fetch(listUrlByEmail, {
          method: 'GET',
          headers: {
            'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
            'Accept': 'application/json'
          }
        })
        if (!listRes2.ok) {
          const text = await listRes2.text()
          return new Response(JSON.stringify({
            error: 'Upstream error (list subscriptions by email)',
            upstream_status: listRes2.status,
            upstream_body: tryParse(text)
          }), {
            status: 502,
            headers: {
              'Content-Type': 'application/json',
              'Access-Control-Allow-Origin': '*'
            }
          })
        }
        const listPayload2 = await listRes2.json()
        first = (listPayload2.list || [])[0]
      }
    }

    if (!first || !first.subscription) {
      // No subscriptions for this user/email
      return new Response(JSON.stringify({
        subscription: null
      }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    const sub = first.subscription
    const subscriptionId = sub.id

    // 2) Fetch subscription details with subscription items embedded (PC 2.0)
    const subDetailUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions/${encodeURIComponent(subscriptionId)}?embed[]=subscription_items`
    const subDetailRes = await fetch(subDetailUrl, {
      method: 'GET',
      headers: {
        'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
        'Accept': 'application/json'
      }
    })

    if (!subDetailRes.ok) {
      const text = await subDetailRes.text()
      return new Response(JSON.stringify({
        error: 'Upstream error (subscription detail)',
        upstream_status: subDetailRes.status,
        upstream_body: tryParse(text)
      }), {
        status: 502,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    const subDetailPayload = await subDetailRes.json()
    const subDetail = subDetailPayload.subscription || {}
    const items = subDetail.subscription_items || []

    // pick the first plan item_price_id (ignore addons)
    let activePlanItemPriceId: string | null = null
    for (const it of items) {
      // In PC 2.0, subscription_items entries contain "item_type" and "item_price_id"
      const itemType = it.item_type || it.item?.type
      const priceId = it.item_price_id || it.item_price?.id
      if (itemType === 'plan' && priceId) {
        activePlanItemPriceId = priceId
        break
      }
    }

    if (!activePlanItemPriceId) {
      // No plan item in subscription (could be addon-only)
      return new Response(JSON.stringify({
        subscription_id: subscriptionId,
        status: subDetail.status,
        current_period_start: toIso(subDetail.current_term_start),
        current_period_end: toIso(subDetail.current_term_end),
        item_price_id: null,
        plan_name: null,
        price: null,
        currency: null,
        billing_period: null,
        billing_period_unit: null
      }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    // 3) Fetch item_price details to display friendly plan name and price
    const priceRes = await fetch(`https://${CHARGEBEE_SITE}.chargebee.com/api/v2/item_prices/${encodeURIComponent(activePlanItemPriceId)}`, {
      method: 'GET',
      headers: {
        'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
        'Accept': 'application/json'
      }
    })

    if (!priceRes.ok) {
      const text = await priceRes.text()
      return new Response(JSON.stringify({
        error: 'Upstream error (item_price detail)',
        upstream_status: priceRes.status,
        upstream_body: tryParse(text),
        item_price_id: activePlanItemPriceId
      }), {
        status: 502,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    const pricePayload = await priceRes.json()
    const ip = pricePayload.item_price || {}
    const result = {
      subscription_id: subscriptionId,
      status: subDetail.status,
      current_period_start: toIso(subDetail.current_term_start),
      current_period_end: toIso(subDetail.current_term_end),
      item_price_id: activePlanItemPriceId,
      plan_name: ip.name || ip.item_id || activePlanItemPriceId,
      price: ip.price_in_decimal ? parseFloat(ip.price_in_decimal) : (typeof ip.price === 'number' ? ip.price / 100 : null),
      currency: ip.currency_code || null,
      billing_period: ip.period || null,
      billing_period_unit: (ip.period_unit || '').toLowerCase() || null
    }

    return new Response(JSON.stringify(result), {
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
      }
    })
  } catch (error) {
    console.error('get-current-subscription error:', error)
    const details = error instanceof Error ? error.message : 'Unknown error'
    return new Response(JSON.stringify({
      error: 'Internal server error',
      details,
      timestamp: new Date().toISOString()
    }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      }
    })
  }
})

function tryParse(text: string) {
  try { return JSON.parse(text) } catch { return text }
}

function toIso(epochSeconds?: number) {
  if (!epochSeconds || typeof epochSeconds !== 'number') return null
  return new Date(epochSeconds * 1000).toISOString()
}