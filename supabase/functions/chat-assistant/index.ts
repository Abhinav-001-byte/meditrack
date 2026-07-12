// Supabase Edge Function: chat-assistant
// Answers natural-language questions about the logged-in user's medications
// and dose logs using Groq's text model. Scoped to the user via their JWT + RLS.
//
// Secrets required:
//   GROQ_API_KEY
// (SUPABASE_URL and SUPABASE_ANON_KEY are provided automatically to edge functions)

import { createClient } from 'jsr:@supabase/supabase-js@2'
import { corsHeaders } from '../_shared/cors.ts'

const GROQ_API_KEY = Deno.env.get('GROQ_API_KEY')!
const GROQ_TEXT_MODEL = 'llama-3.3-70b-versatile'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')!
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )

    const { question } = await req.json()

    const { data: medications } = await supabase.from('medications').select('*')
    const { data: doseLogs } = await supabase
      .from('dose_logs')
      .select('*')
      .order('scheduled_for', { ascending: false })
      .limit(50)

    const context = {
      medications: medications ?? [],
      recent_dose_logs: doseLogs ?? [],
      today: new Date().toISOString(),
    }

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: GROQ_TEXT_MODEL,
        messages: [
          {
            role: 'system',
            content:
              'You are the MediTrack assistant. Answer questions about the user\u2019s medications, ' +
              'stock levels, refill needs, and dosage schedule using ONLY the JSON data provided below. ' +
              'Be concise and direct \u2014 a couple of sentences. Never invent medications not in the data. ' +
              'You are not a doctor: do not give medical advice, only report the user\u2019s own tracked data.\n\n' +
              `DATA:\n${JSON.stringify(context)}`,
          },
          { role: 'user', content: question },
        ],
        temperature: 0.3,
        max_tokens: 300,
      }),
    })

    if (!groqRes.ok) {
      const text = await groqRes.text()
      throw new Error(`Groq API error: ${text}`)
    }

    const data = await groqRes.json()
    const answer = data.choices?.[0]?.message?.content ?? 'I could not generate an answer.'

    return new Response(JSON.stringify({ answer }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
