import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function normalizePhone(value: string): string[] {
  const digits = value.replace(/\\D/g, "");
  const candidates = new Set<string>([digits]);
  if (digits.startsWith("254") && digits.length === 12) candidates.add("0" + digits.slice(3));
  if (digits.startsWith("0") && digits.length === 10) candidates.add("254" + digits.slice(1));
  if (digits.length === 9 && /^[17]/.test(digits)) {
    candidates.add("0" + digits);
    candidates.add("254" + digits);
  }
  return [...candidates].filter(Boolean);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const headers = { ...corsHeaders, "Content-Type": "application/json" };
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });

  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const body = await req.json();
    const identifier = String(body.identifier || "").trim();
    if (!identifier) return new Response(JSON.stringify({ error: "Enter your registered email or phone number." }), { status: 400, headers });

    const email = identifier.toLowerCase();
    const phones = normalizePhone(identifier);

    // Resolve employee accounts by registered email or any common Kenyan phone format.
    let staffQuery = admin.from("staff").select("id,email,phone,status").is("deleted_at", null);
    if (identifier.includes("@")) staffQuery = staffQuery.ilike("email", email);
    else staffQuery = staffQuery.in("phone", phones);
    const { data: staffRows, error: staffError } = await staffQuery.limit(5);
    if (staffError) throw staffError;

    for (const staff of staffRows || []) {
      const { data: account, error: accountError } = await admin.from("personal_portal_accounts")
        .select("user_id,account_status").eq("staff_id", staff.id).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.account_status !== "active") continue;
      const { data: authData, error: authError } = await admin.auth.admin.getUserById(account.user_id);
      if (authError || !authData.user?.email) continue;
      return new Response(JSON.stringify({ email: authData.user.email, employment_status: staff.status }), { status: 200, headers });
    }

    // Resolve investors and short-term/other funders using their registered contact details.
    const partyQuery = admin.from("funding_parties").select("id,email,phone,status");
    const { data: allParties, error: partyError } = await partyQuery.limit(500);
    if (partyError) throw partyError;
    const parties = (allParties || []).filter((party: any) => {
      if (identifier.includes("@")) {
        const stored = String(party.email || "").toLowerCase();
        return stored === email || stored.includes(`<${email}`) || stored.includes(email);
      }
      return phones.includes(String(party.phone || "").replace(/\\D/g, "")) ||
        phones.some((phone) => phone.replace(/^254/, "0") === String(party.phone || "").replace(/\\D/g, ""));
    });

    for (const party of parties || []) {
      const { data: account, error: accountError } = await admin.from("personal_portal_accounts")
        .select("user_id,account_status").eq("funder_id", party.id).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.account_status !== "active") continue;
      const { data: authData, error: authError } = await admin.auth.admin.getUserById(account.user_id);
      if (authError || !authData.user?.email) continue;
      return new Response(JSON.stringify({ email: authData.user.email, employment_status: party.status || "active" }), { status: 200, headers });
    }

    // Investor records are also valid portal identities.
    let investorQuery = admin.from("investors").select("id,email,phone,status");
    if (identifier.includes("@")) investorQuery = investorQuery.ilike("email", email);
    else investorQuery = investorQuery.in("phone", phones);
    const { data: investors, error: investorError } = await investorQuery.limit(10);
    if (investorError) throw investorError;
    for (const investor of investors || []) {
      const { data: account, error: accountError } = await admin.from("personal_portal_accounts")
        .select("user_id,account_status").eq("investor_id", investor.id).maybeSingle();
      if (accountError) throw accountError;
      if (!account || account.account_status !== "active") continue;
      const { data: authData, error: authError } = await admin.auth.admin.getUserById(account.user_id);
      if (authError || !authData.user?.email) continue;
      return new Response(JSON.stringify({ email: authData.user.email, employment_status: investor.status || "active" }), { status: 200, headers });
    }

    return new Response(JSON.stringify({ error: "No active portal account matches that email or phone number." }), { status: 404, headers });
  } catch (error) {
    console.error("portal-login-lookup error", error);
    return new Response(JSON.stringify({ error: "Unable to verify portal login details. Please try again or contact an administrator." }), { status: 500, headers });
  }
});