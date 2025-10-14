// @ts-nocheck
// Fallback to hardcoded values if env vars are not set (for debugging)
const CHARGEBEE_SITE = Deno.env.get('CHARGEBEE_SITE') || 'enyata-test'
const CHARGEBEE_API_KEY = Deno.env.get('CHARGEBEE_API_KEY') || 'test_WDOffoOLVp4VmsweeaBcdSlcureDbvGoAF'

Deno.serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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
    console.log('Fetching plans from Chargebee...')
    console.log('CHARGEBEE_SITE:', CHARGEBEE_SITE)
    console.log('CHARGEBEE_API_KEY exists:', !!CHARGEBEE_API_KEY)
    
    // Use Product Catalog 2.0 item_prices with pagination
    // Remove server-side filters entirely; filter locally to avoid API incompatibilities
    const baseUrl = `https://${CHARGEBEE_SITE}.chargebee.com/api/v2/item_prices?limit=100`
    console.log('Chargebee URL (PC 2.0 - item_prices):', baseUrl)
    
    // Fetch ALL pages from Chargebee Product Catalog 2.0 (server-side; avoids browser CORS)
    const allItems: any[] = []
    let next_offset: string | null = null
    let page = 1
    while (true) {
      const url = next_offset ? `${baseUrl}&offset=${encodeURIComponent(next_offset)}` : baseUrl
      console.log(`Fetching item_prices page ${page} url:`, url)
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Basic ${btoa(CHARGEBEE_API_KEY + ':')}`,
          'Accept': 'application/json'
        }
      })
  
      console.log('Chargebee response status:', response.status)
      console.log('Chargebee response headers:', Object.fromEntries(response.headers.entries()))
  
      if (!response.ok) {
        const errorText = await response.text()
        console.error('Chargebee API error response:', errorText)
        throw new Error(`Chargebee API error: ${response.status} - ${errorText}`)
      }
  
      const payload = await response.json()
      const list = payload.list || []
      console.log(`Fetched ${list.length} item_prices on page ${page}`)
      allItems.push(...list)
  
      next_offset = payload.next_offset || null
      if (!next_offset) break
      page += 1
    }

    // Aggregated result across all pages
    console.log('Chargebee aggregated item_prices count:', allItems.length)

    // Transform Chargebee item prices (Product Catalog 2.0) to our format
    // Filter to likely "plan" prices by requiring period + period_unit (recurring)
    const plans = (allItems || [])
      .map((it: any) => it.item_price)
      // Ensure we only expose actual plan item prices (exclude addons/charges)
      .filter((ip: any) => ip && ip.status === 'active' && ip.item_type === 'plan')
      .map((ip: any) => ({
        // For PC 2.0, item price is the purchasable entity
        id: ip.id, // keep for backwards compatibility
        item_price_id: ip.id,
        item_id: ip.item_id,
        name: ip.name || ip.item_id,
        description: ip.description || 'Healthcare plan',
        // Chargebee returns price in minor units; prefer price_in_decimal when available
        price: ip.price_in_decimal ? parseFloat(ip.price_in_decimal) : (typeof ip.price === 'number' ? ip.price / 100 : 0),
        currency: ip.currency_code || 'USD',
        period: ip.period || 1,
        period_unit: (ip.period_unit || 'month').toLowerCase(),
        status: ip.status
      }))

    console.log('Transformed plans:', plans.length, 'active plans found')

    return new Response(JSON.stringify(plans), {
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type'
      }
    })
  } catch (error) {
    console.error('Error fetching plans:', error)
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'
    return new Response(JSON.stringify({
      error: 'Internal server error',
      details: errorMessage,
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