import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function formatPhone(phone: string) {
  let p = phone.replace(/\D/g, '');
  if (p.startsWith('0')) p = '254' + p.substring(1);
  if (p.length === 9 && !p.startsWith('254')) p = '254' + p;
  return p;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )
    const workerSecret = req.headers.get('x-starlink-worker-secret') || '';
    const { data: workerAuthorized, error: workerAuthError } = await supabase.rpc('verify_queue_worker_secret', { p_secret: workerSecret });
    if (workerAuthError || workerAuthorized !== true) {
      return new Response(JSON.stringify({ error: 'Unauthorized worker request' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 401 });
    }
    const blessedKey = Deno.env.get('BLESSEDTEXTS_API_KEY')

    // 1. Fetch pending SMS messages
    const { data: queue, error } = await supabase
      .from('notification_queue')
      .select('*')
      .eq('status', 'pending')
      .eq('channel', 'sms')
      .neq('event_type', 'ticket_scheduling_correction')
      .lte('scheduled_for', new Date().toISOString())
      .limit(5)
      .order('created_at', { ascending: true })

    if (error) throw error
    if (!queue || queue.length === 0) {
      return new Response(JSON.stringify({ message: 'No pending SMS' }), { headers: corsHeaders, status: 200 })
    }

    let successCount = 0;

    // 2. Loop through and send
    for (const item of queue) {
      const { data: claimedItem, error: claimError } = await supabase.from('notification_queue')
        .update({ status: 'processing' }).eq('id', item.id).eq('status', 'pending').select('id').maybeSingle();
      if (claimError || !claimedItem) continue;
      
      let message = item.payload.message || 'Test message from Starlink';
      const phone = formatPhone(item.recipient_contact);

      // 🔥 CHECK FOR SWAHILI TEMPLATE
      if (item.payload.template_code) {
        const { data: swTemplate } = await supabase
          .from('message_templates')
          .select('body')
          .eq('code', item.payload.template_code)
          .eq('language', 'sw')
          .eq('is_active', true)
          .maybeSingle();

        if (swTemplate && swTemplate.body) {
          // Found Swahili! Replace variables
          message = swTemplate.body
            .replace('{{name}}', item.payload.name || 'Investor')
            .replace('{{amount}}', item.payload.amount || '0')
            .replace('{{link}}', item.payload.link || '');
        }
      }

      try {
        const response = await fetch('https://sms.blessedtexts.com/api/sms/v1/sendsms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({
            api_key: blessedKey,
            sender_id: 'STARLINKLTD',
            message: message,
            phone: phone
          })
        });

        const result = await response.json();
        const resData = result[0] || {};

        if (resData.status_code === '1000') {
          successCount++;
          await supabase.from('notification_logs').insert({
            recipient_contact: phone,
            channel: 'sms',
            status: 'sent',
            provider_message_id: resData.message_id,
            cost: parseFloat(resData.message_cost || '0'),
            message_preview: message
          });
          await supabase.from('notification_queue').update({ status: 'completed' }).eq('id', item.id)
        } else {
          // 🔥 NEW: AUTO-SUPPRESS INVALID NUMBERS (Error 1008)
          if (resData.status_code === '1008') {
            await supabase.from('suppression_list').upsert({ 
                contact: phone, 
                channel: 'sms',
                reason: `Auto-suppressed by system: Invalid number (Error 1008)`
            });
            console.log(`Invalid number ${phone} auto-suppressed.`);
          }

          await supabase.from('notification_logs').insert({
            recipient_contact: phone,
            channel: 'sms',
            status: 'failed',
            error_message: `BlessedTexts Error ${resData.status_code}: ${resData.status_desc}`,
            message_preview: message
          });
          await supabase.from('notification_queue').update({ status: 'failed', attempts: item.attempts + 1 }).eq('id', item.id)
        }
      } catch (err) {
        await supabase.from('notification_logs').insert({
          recipient_contact: phone,
          channel: 'sms',
          status: 'failed',
          error_message: err.message,
          message_preview: message
        });
        await supabase.from('notification_queue').update({ status: 'failed', attempts: item.attempts + 1 }).eq('id', item.id)
      }

      // Throttling
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    return new Response(JSON.stringify({ success: true, processed: successCount }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    })
  }
})