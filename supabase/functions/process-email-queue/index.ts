import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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
    const resendKey = Deno.env.get('RESEND_API_KEY')
    const fromEmail = Deno.env.get('FROM_EMAIL') || 'onboarding@resend.dev'

    // 1. Fetch the next 5 pending emails
    const { data: queue, error } = await supabase
      .from('notification_queue')
      .select('*')
      .eq('status', 'pending')
      .eq('channel', 'email')
      .lte('scheduled_for', new Date().toISOString())
      .limit(5)
      .order('created_at', { ascending: true })

    if (error) throw error
    if (!queue || queue.length === 0) {
      return new Response(JSON.stringify({ message: 'No pending emails' }), { headers: corsHeaders })
    }

    let successCount = 0;

    for (const item of queue) {
      const { data: claimedItem, error: claimError } = await supabase.from('notification_queue')
        .update({ status: 'processing' }).eq('id', item.id).eq('status', 'pending').select('id').maybeSingle();
      if (claimError || !claimedItem) continue;
      
      const subject = item.payload.subject || 'Starlink Notification';
      const htmlBody = item.payload.html || `<p>${item.payload.message}</p>`;
      const email = item.recipient_contact;

      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${resendKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            from: `Starlink Ultranet <${fromEmail}>`,
            to: [email],
            subject: subject,
            html: htmlBody
          })
        });

        const result = await response.json();

        if (response.ok) {
          successCount++;
          await supabase.from('notification_logs').insert({
            recipient_contact: email,
            channel: 'email',
            status: 'sent',
            provider_message_id: result.id,
            message_preview: subject
          });
          await supabase.from('notification_queue').update({ status: 'completed' }).eq('id', item.id)
        } else {
          await supabase.from('notification_logs').insert({
            recipient_contact: email,
            channel: 'email',
            status: 'failed',
            error_message: result.message || 'Resend API Error',
            message_preview: subject
          });
          await supabase.from('notification_queue').update({ status: 'failed', attempts: item.attempts + 1 }).eq('id', item.id)
        }
      } catch (err) {
        await supabase.from('notification_logs').insert({
          recipient_contact: email,
          channel: 'email',
          status: 'failed',
          error_message: err.message,
          message_preview: subject
        });
        await supabase.from('notification_queue').update({ status: 'failed', attempts: item.attempts + 1 }).eq('id', item.id)
      }

      await new Promise(resolve => setTimeout(resolve, 500));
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