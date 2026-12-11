import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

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
    const apiKey = Deno.env.get('KREATIVE_API_KEY')
    const apiUrl = Deno.env.get('KREATIVE_BASE_URL')

    // 1. Fetch pending WhatsApp messages
    const { data: queue, error } = await supabase
      .from('notification_queue')
      .select('*')
      .eq('status', 'pending')
      .eq('channel', 'whatsapp')
      .neq('event_type', 'ticket_scheduling_correction')
      .lte('scheduled_for', new Date().toISOString())
      .limit(5)

    if (error) throw error;
    if (!queue || queue.length === 0) {
      return new Response(JSON.stringify({ message: 'No pending WhatsApp' }), { headers: corsHeaders, status: 200 });
    }

    let successCount = 0;

    for (const item of queue) {
      const { data: claimedItem, error: claimError } = await supabase.from('notification_queue')
        .update({ status: 'processing' }).eq('id', item.id).eq('status', 'pending').select('id').maybeSingle();
      if (claimError || !claimedItem) continue;
      
      const message = item.payload.message || 'Test message';
      
      // Format phone: ensure it starts with + and country code (e.g. +254110641185)
      let phone = item.recipient_contact.replace(/\D/g, ''); 
      if (phone.startsWith('0')) phone = '254' + phone.substring(1);
      if (!phone.startsWith('254')) phone = '254' + phone;
      const formattedPhone = `+${phone}`;

      try {
        // EXACT PAYLOAD FROM THE CLIENT'S SNIPPET
        const response = await fetch(apiUrl, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            phoneNumber: formattedPhone,
            message: message,
            type: "text"
          })
        });

        const result = await response.json();

        if (response.ok) {
          successCount++;
          await supabase.from('notification_logs').insert({
            recipient_contact: formattedPhone,
            channel: 'whatsapp',
            status: 'sent',
            message_preview: message
          });
          await supabase.from('notification_queue').update({ status: 'completed' }).eq('id', item.id)
        } else {
          // Log the full error response
          throw new Error(JSON.stringify(result));
        }
      } catch (err) {
        // Preserve the administrator's selected channel; do not silently switch providers.
        await supabase.from('notification_queue').update({ status: 'failed', attempts: (item.attempts || 0) + 1 }).eq('id', item.id)
        
        await supabase.from('notification_logs').insert({
            recipient_contact: formattedPhone,
            channel: 'whatsapp',
            status: 'failed',
            error_message: `APIWAP Error: ${err.message}`,
            message_preview: message
        });
      }

      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    return new Response(JSON.stringify({ success: true, processed: successCount }), { headers: corsHeaders, status: 200 });

  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), { headers: corsHeaders, status: 500 });
  }
})