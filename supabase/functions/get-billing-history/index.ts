// @ts-nocheck
// Returns billing history (invoices) and subscriptions summary for a customer.
// Query (any one is sufficient):
//   GET ?customerId={supabase_user_id}
//   GET ?email={customer_email}
//
// Response:
// {
//   "customer_id": "cb_... or supabase uuid if set",
//   "invoices": [{
//     "id": "inv_xxx",
//     "subscription_id": "sub_xxx",
//     "status": "paid",
//     "amount_paid": 2999,              // minor units (cents)
//     "amount_due": 0,                  // minor units
//     "currency_code": "USD",
//     "date": 1727481600,               // epoch seconds
//     "paid_at": 1727485200,            // epoch seconds or null
//     "due_date": 1727485200,           // epoch seconds or null
//     "line_items": [{
//        "entity_type": "item_price",
//        "entity_id": "plan_monthly_gold",
//        "date_from": 1727481600,       // epoch seconds (if present)
//        "date_to": 1729987200          // epoch seconds (if present)
//     }]
//   }, ...],
//   "subscriptions": [{
//     "id": "sub_xxx",
//     "status": "active",
//     "current_term_start": 1727481600,
//     "current_term_end": 1729987200,
//     "billing_period_unit": "month",
//     "plan_item_price_id": "plan_monthly_gold"
//   }]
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

    // Resolve Chargebee customer id
    let chargebeeCustomerId: string | null = null

    if (customerIdParam) {
      // First try listing subscriptions by provided id to validate mapping
      const testUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions?customer_id[is]=${encodeURIComponent(customerIdParam)}&limit=1`
      const testRes = await cbGet(testUrl)
      if (testRes.ok) {
        const first = (testRes.payload.list || [])[0]
        if (first?.subscription?.customer_id) {
          chargebeeCustomerId = first.subscription.customer_id
        }
      }
    }

    // Fallback: find a customer by email
    if (!chargebeeCustomerId && emailParam) {
      const custRes = await cbGet(`https://${CHARGEBEE_SITE}.chargebee.com/api/v2/customers?email[is]=${encodeURIComponent(emailParam)}&limit=1`)
      if (!custRes.ok) {
        return upstreamError('find customer by email', custRes.status, custRes.errorText)
      }
      chargebeeCustomerId = (custRes.payload.list || [])[0]?.customer?.id || null
    }

    if (!chargebeeCustomerId && customerIdParam) {
      // Last resort: assume provided id is accepted by Chargebee APIs
      chargebeeCustomerId = customerIdParam
    }

    if (!chargebeeCustomerId) {
      return new Response(JSON.stringify({
        customer_id: null,
        invoices: [],
        subscriptions: []
      }), {
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    // Fetch invoices (paginate)
    const invoices: any[] = []
    let inv_offset: string | null = null
    let page = 1
    do {
      const invUrl = inv_offset
        ? `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/invoices?customer_id[is]=${encodeURIComponent(chargebeeCustomerId)}&sort_by[desc]=date&limit=100&offset=${encodeURIComponent(inv_offset)}`
        : `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/invoices?customer_id[is]=${encodeURIComponent(chargebeeCustomerId)}&sort_by[desc]=date&limit=100`
      const invRes = await cbGet(invUrl)
      if (!invRes.ok) {
        return upstreamError('list invoices', invRes.status, invRes.errorText)
      }
      const lp = invRes.payload
      const list = lp.list || []
      for (const it of list) {
        const inv = it.invoice
        invoices.push({
          id: inv.id,
          subscription_id: inv.subscription_id || null,
          status: inv.status,
          amount_paid: inv.amount_paid,
          amount_due: inv.amount_due,
          currency_code: inv.currency_code,
          date: inv.date,
          paid_at: inv.paid_at || null,
          due_date: inv.due_date || null,
          line_items: (inv.line_items || []).map((li: any) => ({
            entity_type: li.entity_type,
            entity_id: li.entity_id,
            date_from: li.date_from || null,
            date_to: li.date_to || null,
            unit_amount: li.unit_amount,
            quantity: li.quantity
          }))
        })
      }
      inv_offset = lp.next_offset || null
      page += 1
    } while (inv_offset)

    // Fetch subscriptions summary (paginate)
    const subscriptions: any[] = []
    let sub_offset: string | null = null
    page = 1
    do {
      const subUrl = sub_offset
        ? `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions?customer_id[is]=${encodeURIComponent(chargebeeCustomerId)}&sort_by[desc]=created_at&limit=100&offset=${encodeURIComponent(sub_offset)}`
        : `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/subscriptions?customer_id[is]=${encodeURIComponent(chargebeeCustomerId)}&sort_by[desc]=created_at&limit=100`
      const subRes = await cbGet(subUrl)
      if (!subRes.ok) {
        return upstreamError('list subscriptions', subRes.status, subRes.errorText)
      }
      const lp = subRes.payload
      const list = lp.list || []
      for (const it of list) {
        const sub = it.subscription
        // Try resolve the primary plan item_price from subscription_items embed when available
        let planItemPriceId: string | null = null
        if (sub.subscription_items && Array.isArray(sub.subscription_items)) {
          for (const si of sub.subscription_items) {
            const itemType = si.item_type || si.item?.type
            const priceId = si.item_price_id || si.item_price?.id
            if (itemType === 'plan' && priceId) {
              planItemPriceId = priceId
              break
            }
          }
        }
        subscriptions.push({
          id: sub.id,
          status: sub.status,
          current_term_start: sub.current_term_start,
          current_term_end: sub.current_term_end,
          billing_period_unit: sub.billing_period_unit,
          plan_item_price_id: planItemPriceId
        })
      }
      sub_offset = lp.next_offset || null
      page += 1
    } while (sub_offset)

    return new Response(JSON.stringify({
      customer_id: chargebeeCustomerId,
      invoices,
      subscriptions
    }), {
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
      }
    })
  } catch (error) {
    console.error('get-billing-history error:', error)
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

async function cbGet(url: string): Promise<{ ok: boolean, status: number, payload?: any, errorText?: string }> {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
      'Accept': 'application/json'
    }
  })
  if (!res.ok) {
    const text = await res.text()
    return { ok: false, status: res.status, errorText: text }
  }
  const payload = await res.json()
  return { ok: true, status: 200, payload }
}

function upstreamError(where: string, status: number, text?: string) {
  return new Response(JSON.stringify({
    error: `Upstream error (${where})`,
    upstream_status: status,
    upstream_body: tryParse(text || '')
  }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    }
  })
}

function tryParse(text: string) {
  try { return JSON.parse(text) } catch { return text }
}