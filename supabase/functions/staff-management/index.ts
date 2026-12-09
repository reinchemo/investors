import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return reply({ error: "Sign in is required." }, 401);

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const token = authHeader.replace(/^Bearer\s+/i, "");

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // Validate the signed access token through Supabase's JWT-claims verifier.
    const { data: claimsData, error: claimsError } = await admin.auth.getClaims(token);
    const callerId = claimsData?.claims?.sub;
    if (claimsError || typeof callerId !== "string") {
      console.error("Staff-management token verification failed:", claimsError?.message);
      return reply({ error: "Your session could not be verified. Please sign in again." }, 401);
    }

    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Invalid request." }, 400);
    const action = String(body.action || "");

    const { data: roleRows, error: roleError } = await admin
      .from("user_roles").select("roles!inner(is_full_admin)").eq("user_id", callerId);
    if (roleError) throw roleError;
    const isFullAdmin = (roleRows || []).some((row: any) => {
      const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
      return role?.is_full_admin === true;
    });
    if (!isFullAdmin) return reply({ error: "Full Administrator permission is required." }, 403);

    if (action === "list_staff") {
      const { data, error } = await admin
        .from("staff")
        .select("id,employee_number,full_name,role,phone,email,status,start_date,end_date,annual_leave_days,location_id,address,payment_method,salary")
        .is("deleted_at", null)
        .order("full_name");
      if (error) throw error;

      const ids = (data || []).map((x: any) => x.id);
      const { data: links, error: linkError } = ids.length
        ? await admin.from("personal_portal_accounts").select("staff_id,account_status").in("staff_id", ids)
        : { data: [], error: null };
      if (linkError) throw linkError;
      const linked = new Map((links || []).map((x: any) => [x.staff_id, x.account_status]));
      return reply({
        success: true,
        staff: (data || []).map((x: any) => ({
          ...x,
          portal_account_status: linked.get(x.id) || null,
        })),
      });
    }

    if (action === "delete_salary_deduction") {
      const deductionId = Number(body.deduction_id);
      const reason = String(body.reason || "").trim().slice(0, 500);
      if (!Number.isSafeInteger(deductionId) || deductionId <= 0) return reply({ error: "Select a valid deduction record." }, 400);
      if (reason.length < 3) return reply({ error: "A deletion reason of at least 3 characters is required." }, 400);

      const { data: existing, error: existingError } = await admin.from("staff_salary_deductions")
        .select("id,staff_id,amount,reason,deduction_type,effective_period,status,applied_at,applied_payroll_item_id,created_by")
        .eq("id", deductionId).maybeSingle();
      if (existingError) throw existingError;
      if (!existing || existing.status === "cancelled") return reply({ error: "Deduction not found or already deleted." }, 404);

      const cancelledAt = new Date().toISOString();
      const { data: deleted, error: deleteError } = await admin.from("staff_salary_deductions")
        .update({ status: "cancelled", cancelled_by: callerId, cancelled_at: cancelledAt, cancellation_reason: reason })
        .eq("id", deductionId).neq("status", "cancelled")
        .select("id,staff_id,status,cancelled_at,applied_at,applied_payroll_item_id").maybeSingle();
      if (deleteError) throw deleteError;
      if (!deleted) return reply({ error: "The deduction was already deleted. Refresh the list." }, 409);

      // Remove the matching record-created notification from the employee portal inbox.
      const { error: notificationError } = await admin.from("notifications")
        .delete().eq("dedupe_key", "salary-deduction:" + deductionId);
      if (notificationError) console.error("Deduction deleted; linked portal notification could not be removed:", notificationError.message);

      try {
        await admin.from("audit_log").insert({
          actor: callerId,
          action: "SALARY_DEDUCTION_DELETED",
          module: "Payroll",
          entity_id: String(deductionId),
          record_before: existing,
          record_after: { status: "cancelled", cancelled_at: cancelledAt, payroll_history_preserved: Boolean(existing.applied_at || existing.applied_payroll_item_id) },
          changed_fields: ["status", "cancelled_by", "cancelled_at", "cancellation_reason"],
          reason,
          device_info: request.headers.get("user-agent"),
        });
      } catch (auditError) {
        console.error("Salary deduction deletion audit failed:", auditError);
      }

      return reply({
        success: true,
        deduction: deleted,
        payroll_history_preserved: Boolean(existing.applied_at || existing.applied_payroll_item_id),
        portal_notification_removed: !notificationError,
        message: "Deduction deleted from active records and employee portal. Existing payroll history was preserved."
      });
    }

    if (action === "list_salary_deductions") {
      const { data, error } = await admin
        .from("staff_salary_deductions")
        .select("id,staff_id,amount,amount_basis,is_admin_configured,ends_period,reason,deduction_type,effective_period,status,created_at,created_by,applied_at,applied_payroll_item_id,entry_method,mpesa_reference,mpesa_date")
        .neq("status", "cancelled")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return reply({ success: true, deductions: data || [] });
    }

    if (action === "save_salary_deduction_rule") {
      const id = body.id == null || body.id === "" ? null : Number(body.id);
      const staffId = Number(body.staff_id);
      const amount = Number(body.amount);
      const amountBasis = String(body.amount_basis || "fixed");
      const deductionType = String(body.deduction_type || "one_time");
      const effectivePeriod = String(body.effective_period || "");
      const endsPeriod = String(body.ends_period || "") || null;
      const reason = String(body.reason || "").trim();
      if (!Number.isSafeInteger(staffId) || staffId <= 0) return reply({ error: "Select a valid employee." }, 400);
      if (!Number.isFinite(amount) || amount <= 0 || amount > (amountBasis === "percentage" ? 100 : 100000000)) return reply({ error: amountBasis === "percentage" ? "Percentage must be greater than 0 and no more than 100." : "Enter a valid fixed amount." }, 400);
      if (!["fixed", "percentage"].includes(amountBasis)) return reply({ error: "Choose fixed amount or percentage." }, 400);
      if (!["one_time", "recurring"].includes(deductionType)) return reply({ error: "Choose one-time or recurring." }, 400);
      if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(effectivePeriod)) return reply({ error: "Choose a valid effective month." }, 400);
      if (endsPeriod && (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(endsPeriod) || endsPeriod < effectivePeriod)) return reply({ error: "The end month must be the same as or later than the effective month." }, 400);
      if (deductionType === "one_time" && endsPeriod) return reply({ error: "One-time deductions do not need an end month." }, 400);
      if (reason.length < 3 || reason.length > 500) return reply({ error: "Enter a reason between 3 and 500 characters." }, 400);
      const { data: employee, error: employeeError } = await admin.from("staff")
        .select("id,status").eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (employeeError) throw employeeError;
      if (!employee || employee.status !== "active") return reply({ error: "Only active employees can have a new deduction rule." }, 404);
      const values = { staff_id: staffId, amount, amount_basis: amountBasis, is_admin_configured: true,
        ends_period: endsPeriod, reason, deduction_type: deductionType, effective_period: effectivePeriod };
      if (id !== null) {
        if (!Number.isSafeInteger(id) || id <= 0) return reply({ error: "Invalid deduction record." }, 400);
        const { data: existing, error: existingError } = await admin.from("staff_salary_deductions")
          .select("id,status,applied_at,applied_payroll_item_id,is_admin_configured").eq("id", id).maybeSingle();
        if (existingError) throw existingError;
        if (!existing || !existing.is_admin_configured) return reply({ error: "This record is not an editable admin deduction rule." }, 404);
        if (existing.status !== "approved" || existing.applied_at || existing.applied_payroll_item_id) return reply({ error: "Processed or cancelled deductions cannot be edited. Create a new rule for future payroll instead." }, 409);
        const { data, error } = await admin.from("staff_salary_deductions").update(values)
          .eq("id", id).eq("status", "approved").is("applied_at", null).is("applied_payroll_item_id", null)
          .select("id,staff_id,amount,amount_basis,is_admin_configured,ends_period,reason,deduction_type,effective_period,status").maybeSingle();
        if (error) throw error;
        if (!data) return reply({ error: "The deduction changed or was processed. Refresh and try again." }, 409);
        return reply({ success: true, deduction: data, message: "Deduction rule updated. Basic salary and processed payroll were not changed." });
      }
      const { data, error } = await admin.from("staff_salary_deductions").insert({
        ...values, status: "approved", created_by: callerId, mpesa_reference: null, finance_transaction_id: null
      }).select("id,staff_id,amount,amount_basis,is_admin_configured,ends_period,reason,deduction_type,effective_period,status,created_at").single();
      if (error) throw error;
      return reply({ success: true, deduction: data, message: "Deduction rule saved for future payroll. Basic salary and Finance ledger were not changed." });
    }

    if (action === "create_salary_deduction") {
      const staffId = Number(body.staff_id);
      const amount = Number(body.amount);
      const entryMethod = String(body.entry_method || "manual");
      const mpesaMessage = String(body.mpesa_message || "").trim().slice(0, 2000);
      const mpesaReference = String(body.mpesa_reference || "").trim().toUpperCase();
      const reason = String(body.reason || "").trim();
      const deductionType = String(body.deduction_type || "one_time");
      const effectivePeriod = String(body.effective_period || "");
      if (!Number.isSafeInteger(staffId) || staffId <= 0) return reply({ error: "Select a valid employee." }, 400);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) return reply({ error: "Enter a valid deduction amount greater than zero." }, 400);
      if (!["manual", "mpesa"].includes(entryMethod)) return reply({ error: "Choose manual entry or M-PESA." }, 400);
      if (reason.length < 3 || reason.length > 500) return reply({ error: "Enter a reason between 3 and 500 characters." }, 400);
      if (!["one_time", "recurring"].includes(deductionType)) return reply({ error: "Select a valid deduction type." }, 400);
      if (!/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(effectivePeriod)) return reply({ error: "Select a valid effective payroll month." }, 400);

      let mpesaDate: string | null = null;
      if (entryMethod === "mpesa") {
        if (!mpesaMessage || !/^[A-Z0-9]{8,12}$/.test(mpesaReference)) return reply({ error: "For M-PESA entries, provide the confirmation message and a valid transaction code." }, 400);
        const extracted = mpesaMessage.match(/(?:Ksh|KES)\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
        const extractedAmount = extracted ? Number(extracted[1].replace(/,/g, "")) : NaN;
        if (!Number.isFinite(extractedAmount) || Math.abs(extractedAmount - amount) > 0.009) return reply({ error: "The entered amount must match the amount in the M-PESA confirmation." }, 400);
        const dateMatch = mpesaMessage.match(/on\s+(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
        if (dateMatch) {
          const year = Number(dateMatch[3].length === 2 ? "20" + dateMatch[3] : dateMatch[3]);
          const month = Number(dateMatch[2]);
          const day = Number(dateMatch[1]);
          const parsed = new Date(Date.UTC(year, month - 1, day));
          if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return reply({ error: "The date in the M-PESA confirmation is invalid." }, 400);
          mpesaDate = parsed.toISOString().slice(0, 10);
        } else {
          mpesaDate = new Date().toISOString().slice(0, 10);
        }
        const { data: dup, error: dupErr } = await admin.from("staff_salary_deductions")
          .select("id").eq("mpesa_reference", mpesaReference).maybeSingle();
        if (dupErr) throw dupErr;
        if (dup) return reply({ error: "This M-PESA transaction code has already been recorded as a deduction.", duplicate: true }, 409);
      } else if (mpesaReference || mpesaMessage) {
        return reply({ error: "Clear M-PESA details when using manual entry." }, 400);
      }

      const { data: employee, error: employeeError } = await admin.from("staff")
        .select("id,full_name,employee_number,salary,status")
        .eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (employeeError) throw employeeError;
      if (!employee || employee.status !== "active") return reply({ error: "Only active employees can receive a new deduction." }, 404);

      const { data, error } = await admin.from("staff_salary_deductions").insert({
        staff_id: staffId, amount, reason, deduction_type: deductionType, effective_period: effectivePeriod,
        status: "approved", created_by: callerId, mpesa_reference: entryMethod === "mpesa" ? mpesaReference : null,
        mpesa_date: mpesaDate, entry_method: entryMethod, amount_basis: "fixed",
        is_admin_configured: false, finance_transaction_id: null
      }).select("id,staff_id,amount,reason,deduction_type,effective_period,status,created_at,created_by,mpesa_reference,mpesa_date,entry_method,finance_transaction_id").single();
      if (error) {
        if (error.code === "23505") return reply({ error: "This M-PESA reference has already been recorded for a salary deduction." }, 409);
        throw error;
      }
      const { data: link, error: linkError } = await admin.from("personal_portal_accounts")
        .select("user_id").eq("staff_id", staffId).eq("account_status", "active").maybeSingle();
      if (linkError) console.error("Deduction saved; employee portal lookup failed:", linkError.message);
      let notified = false;
      if (link?.user_id) {
        const sourceText = entryMethod === "mpesa" ? "M-PESA reference: " + mpesaReference + "." : "Entry method: Manual admin entry.";
        const { error: nErr } = await admin.from("notifications").insert({
          recipient_user_id: link.user_id, kind: "salary_deduction", severity: "warning", title: "Salary deduction recorded",
          body: `A deduction of KSh ${amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} was recorded for ${effectivePeriod}. Reason: ${reason}. ${sourceText}`,
          link_view: "earnings", link_ref: String(data.id), dedupe_key: "salary-deduction:" + data.id, created_by: callerId,
          metadata: { staff_id: staffId, deduction_id: data.id, amount, effective_period: effectivePeriod, entry_method: entryMethod, mpesa_reference: entryMethod === "mpesa" ? mpesaReference : null }
        });
        if (nErr) console.error("Deduction saved; employee notification failed:", nErr.message);
        else notified = true;
      }
      return reply({
        success: true, deduction: data, notification_sent: notified,
        employee: { id: employee.id, full_name: employee.full_name, employee_number: employee.employee_number },
        message: "Deduction saved for payroll using " + (entryMethod === "mpesa" ? "M-PESA-confirmed" : "manual") + " entry. Basic salary and Finance ledger were not changed. " + (notified ? "Employee portal notified." : "No active portal account is linked to this employee.")
      });
    }

    if (action === "list_salary_advances") {
      const { data, error } = await admin
        .from("staff_salary_advances")
        .select("id,staff_id,request_amount,approved_amount,reason,request_period,status,requested_at,reviewed_at,decision_reason,granted_at,deducted_at,payroll_item_id")
        .order("requested_at", { ascending: false }).limit(500);
      if (error) throw error;
      const ids = [...new Set((data || []).map((x: any) => x.staff_id))];
      const { data: people, error: peopleError } = ids.length
        ? await admin.from("staff").select("id,full_name,employee_number,salary").in("id", ids)
        : { data: [], error: null };
      if (peopleError) throw peopleError;
      const byId = new Map((people || []).map((x: any) => [x.id, x]));
      return reply({ success: true, advances: (data || []).map((x: any) => ({ ...x, employee: byId.get(x.staff_id) || null })) });
    }

    if (action === "review_salary_advance") {
      const id = Number(body.id);
      const decision = String(body.decision || "");
      const decisionReason = String(body.decision_reason || "").trim();
      const approvedAmount = Number(body.approved_amount);
      if (!Number.isSafeInteger(id) || id <= 0) return reply({ error: "Select a valid advance request." }, 400);
      if (!["approved", "rejected"].includes(decision)) return reply({ error: "Choose approve or reject." }, 400);
      if (decision === "rejected" && decisionReason.length < 3) return reply({ error: "Enter a reason for rejection." }, 400);
      const { data: request, error: requestError } = await admin.from("staff_salary_advances").select("id,status,request_amount,staff_id").eq("id", id).maybeSingle();
      if (requestError) throw requestError;
      if (!request || request.status !== "requested") return reply({ error: "This request is no longer awaiting review." }, 409);
      if (decision === "approved" && (!Number.isFinite(approvedAmount) || approvedAmount <= 0 || approvedAmount > Number(request.request_amount))) return reply({ error: "Approved amount must be greater than zero and cannot exceed the requested amount." }, 400);
      const { data, error } = await admin.from("staff_salary_advances").update({
        status: decision, approved_amount: decision === "approved" ? approvedAmount : null,
        reviewed_by: callerId, reviewed_at: new Date().toISOString(),
        decision_reason: decisionReason || (decision === "approved" ? "Approved" : null), updated_at: new Date().toISOString()
      }).eq("id", id).eq("status", "requested").select("*").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "The request changed while being reviewed. Refresh and try again." }, 409);
      return reply({ success: true, advance: data });
    }

    if (action === "grant_salary_advance") {
      const id = Number(body.id);
      if (!Number.isSafeInteger(id) || id <= 0) return reply({ error: "Select a valid advance request." }, 400);
      const { data, error } = await admin.from("staff_salary_advances").update({
        status: "paid", granted_by: callerId, granted_at: new Date().toISOString(), updated_at: new Date().toISOString()
      }).eq("id", id).eq("status", "approved").select("*").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Only approved requests can be marked as granted." }, 409);
      return reply({ success: true, advance: data });
    }

    if (action === "apply_salary_advances") {
      const runId = Number(body.run_id);
      if (!Number.isSafeInteger(runId) || runId <= 0) return reply({ error: "A valid payroll run is required." }, 400);
      const { data: run, error: runError } = await admin.from("payroll_runs").select("id,period,status").eq("id", runId).maybeSingle();
      if (runError) throw runError;
      if (!run || run.status !== "posted") return reply({ error: "Advances can only be marked deducted after payroll is posted." }, 409);
      const { data: items, error: itemsError } = await admin.from("payroll_items").select("id,staff_id,advance_deduction").eq("run_id", runId);
      if (itemsError) throw itemsError;
      const plans: any[] = [];
      for (const item of items || []) {
        const expected = Number(item.advance_deduction || 0);
        const { data: advances, error: advError } = await admin.from("staff_salary_advances")
          .select("id,approved_amount").eq("staff_id", item.staff_id).eq("request_period", run.period).eq("status", "paid").is("payroll_item_id", null);
        if (advError) throw advError;
        const actual = (advances || []).reduce((sum: number, a: any) => sum + Number(a.approved_amount || 0), 0);
        if (Math.abs(actual - expected) > 0.01) return reply({ error: "Salary advance records changed during payroll preparation. Refresh and rebuild the draft." }, 409);
        if (actual > 0) plans.push({ itemId: item.id, amount: actual, ids: (advances || []).map((a: any) => a.id) });
      }
      // Validate every employee first, then link records. This avoids partial linking on a mismatch.
      let linked = 0;
      for (const plan of plans) {
        const { error: linkError } = await admin.from("staff_salary_advances").update({
          status: "deducted", payroll_item_id: plan.itemId, deducted_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }).in("id", plan.ids).eq("status", "paid").is("payroll_item_id", null);
        if (linkError) throw linkError;
        linked += plan.amount;
      }
      return reply({ success: true, linked_amount: linked });
    }

    if (action === "release_salary_advances") {
      const runId = Number(body.run_id);
      if (!Number.isSafeInteger(runId) || runId <= 0) return reply({ error: "A valid payroll run is required." }, 400);
      const { data: run, error: runError } = await admin.from("payroll_runs").select("id,status").eq("id", runId).maybeSingle();
      if (runError) throw runError;
      if (!run || run.status !== "cancelled") return reply({ error: "Only cancelled payroll runs can release linked advances." }, 409);
      const { data: items, error: itemsError } = await admin.from("payroll_items").select("id").eq("run_id", runId);
      if (itemsError) throw itemsError;
      const ids = (items || []).map((x: any) => x.id);
      if (!ids.length) return reply({ success: true, released: 0 });
      const { data, error } = await admin.from("staff_salary_advances").update({
        status: "paid", payroll_item_id: null, deducted_at: null, updated_at: new Date().toISOString()
      }).in("payroll_item_id", ids).eq("status", "deducted").select("id");
      if (error) throw error;
      return reply({ success: true, released: (data || []).length });
    }

    if (action === "create_staff") {
      const fullName = String(body.full_name || "").trim();
      const employeeNumber = String(body.employee_number || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const role = String(body.role || "Employee").trim();
      const phone = String(body.phone || "").trim();
      if (!fullName || fullName.length > 150 || !employeeNumber || employeeNumber.length > 40) {
        return reply({ error: "Full name and employee number are required." }, 400);
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);

      const { data, error } = await admin.from("staff").insert({
        full_name: fullName,
        employee_number: employeeNumber,
        email: email || null,
        role: role || "Employee",
        phone: phone || null,
        status: "active",
        start_date: body.start_date || new Date().toISOString().slice(0, 10),
        notes: "Created through STARLINK Staff Management",
      }).select("id,employee_number,full_name,email,status").single();

      if (error) {
        if (error.code === "23505") return reply({ error: "That employee number already exists." }, 409);
        throw error;
      }
      return reply({ success: true, employee: data });
    }

    if (action === "update_staff") {
      const staffId = Number(body.staff_id);
      const fullName = String(body.full_name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const phone = String(body.phone || "").trim();
      const role = String(body.role || "Employee").trim();
      const status = String(body.status || "active").toLowerCase();
      const startDate = body.start_date ? String(body.start_date) : null;
      const salaryProvided = body.salary !== undefined && body.salary !== null && body.salary !== "";
      const newSalary = salaryProvided ? Number(body.salary) : null;
      const salaryEffectiveFrom = body.salary_effective_from ? String(body.salary_effective_from) : new Date().toISOString().slice(0, 10);
      const salaryReason = String(body.salary_reason || "").trim();
      if (salaryProvided && (!Number.isFinite(newSalary) || newSalary < 0)) return reply({ error: "Enter a valid non-negative monthly salary." }, 400);
      if (!Number.isSafeInteger(staffId) || staffId <= 0) return reply({ error: "Select a valid employee." }, 400);
      if (!fullName || fullName.length > 150) return reply({ error: "Enter the employee's full name (maximum 150 characters)." }, 400);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400);
      if (!["active", "inactive"].includes(status)) return reply({ error: "Choose active or inactive employment status." }, 400);
      const { data: current, error: currentError } = await admin.from("staff")
        .select("id,status,deleted_at,salary").eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (currentError) throw currentError;
      if (!current) return reply({ error: "Employee record not found." }, 404);
      const update: Record<string, unknown> = {
        full_name: fullName, email: email || null, phone: phone || null, role: role || "Employee",
        status, start_date: startDate,
        payment_method: body.payment_method ? String(body.payment_method) : null,
        address: body.address ? String(body.address).trim().slice(0, 250) : null,
        updated_at: new Date().toISOString(), updated_by: callerId,
      };
      const salaryChanged = salaryProvided && Number(current.salary || 0) !== newSalary;
      if (salaryChanged && (!salaryReason || salaryReason.length > 250)) {
        return reply({ error: "A short reason is required when changing an employee's salary." }, 400);
      }
      if (salaryChanged && !/^\d{4}-\d{2}-\d{2}$/.test(salaryEffectiveFrom)) {
        return reply({ error: "Choose a valid salary effective date." }, 400);
      }
      if (salaryChanged) update.salary = newSalary;
      if (status === "inactive" && current.status === "active") update.end_date = new Date().toISOString().slice(0, 10);
      if (status === "active" && current.status !== "active") update.end_date = null;
      const { data, error } = await admin.from("staff").update(update).eq("id", staffId)
        .select("id,employee_number,full_name,email,phone,role,status,start_date,end_date").single();
      if (error) throw error;
      if (salaryChanged) {
        // Close the prior salary period before inserting the new effective rate.
        // This prevents overlapping open-ended history rows from blocking payroll.
        const { data: priorHistory, error: priorHistoryError } = await admin
          .from("staff_salary_history")
          .select("id,effective_from,effective_to")
          .eq("staff_id", staffId)
          .lt("effective_from", salaryEffectiveFrom)
          .or(`effective_to.is.null,effective_to.gte.${salaryEffectiveFrom}`);
        if (priorHistoryError) {
          await admin.from("staff").update({ salary: current.salary }).eq("id", staffId);
          throw new Error("Salary history could not be checked; the previous salary was restored. " + priorHistoryError.message);
        }
        const effectiveDayBefore = new Date(Date.parse(salaryEffectiveFrom + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
        const { error: closeError } = await admin.from("staff_salary_history")
          .update({ effective_to: effectiveDayBefore })
          .eq("staff_id", staffId)
          .lt("effective_from", salaryEffectiveFrom)
          .or(`effective_to.is.null,effective_to.gte.${salaryEffectiveFrom}`);
        if (closeError) {
          await admin.from("staff").update({ salary: current.salary }).eq("id", staffId);
          throw new Error("The previous salary period could not be closed; the previous salary was restored. " + closeError.message);
        }
        const { error: historyError } = await admin.from("staff_salary_history").insert({
          staff_id: staffId,
          monthly_salary: newSalary,
          effective_from: salaryEffectiveFrom,
          effective_to: null,
          reason: salaryReason,
          created_by: callerId,
        });
        if (historyError) {
          for (const prior of priorHistory || []) {
            await admin.from("staff_salary_history").update({ effective_to: prior.effective_to }).eq("id", prior.id);
          }
          await admin.from("staff").update({ salary: current.salary }).eq("id", staffId);
          throw new Error("Salary history could not be saved; the previous salary and history periods were restored. " + historyError.message);
        }
      }
      return reply({ success: true, employee: data, message: salaryChanged ? "Employee record and salary history updated." : "Employee record updated." });
    }

    if (action === "delete_staff") {
      const staffId = Number(body.staff_id);
      const reason = String(body.reason || "").trim().slice(0, 250);
      if (!Number.isSafeInteger(staffId) || staffId <= 0) return reply({ error: "Select a valid employee." }, 400);
      if (!reason) return reply({ error: "A reason is required before deleting an employee record." }, 400);

      const { data: current, error: currentError } = await admin
        .from("staff").select("id,employee_number,full_name,status,deleted_at")
        .eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (currentError) throw currentError;
      if (!current) return reply({ error: "Employee record not found or already deleted." }, 404);

      const deletedAt = new Date().toISOString();
      const { data: archived, error: archiveError } = await admin.from("staff")
        .update({ deleted_at: deletedAt, status: "inactive", end_date: new Date().toISOString().slice(0, 10), updated_at: deletedAt, updated_by: callerId })
        .eq("id", staffId).is("deleted_at", null)
        .select("id,employee_number,full_name,status,deleted_at").single();
      if (archiveError) throw archiveError;

      const { data: links, error: linksError } = await admin.from("personal_portal_accounts")
        .select("id,user_id,account_status").eq("staff_id", staffId);
      if (linksError) {
        await admin.from("staff").update({ deleted_at: null, status: current.status, end_date: null }).eq("id", staffId);
        throw linksError;
      }

      if (links?.length) {
        const { error: suspendError } = await admin.from("personal_portal_accounts")
          .update({ account_status: "suspended" }).eq("staff_id", staffId);
        if (suspendError) {
          await admin.from("staff").update({ deleted_at: null, status: current.status, end_date: null }).eq("id", staffId);
          throw suspendError;
        }
      }

      try {
        await admin.from("audit_log").insert({
          actor: callerId,
          action: "EMPLOYEE_SOFT_DELETED",
          module: "Staff Management",
          entity_id: String(staffId),
          record_before: { employee_number: current.employee_number, full_name: current.full_name, status: current.status },
          record_after: { deleted_at: deletedAt, status: "inactive", portal_access_suspended: Boolean(links?.length) },
          changed_fields: ["deleted_at", "status", "portal_access"],
          reason,
          device_info: request.headers.get("user-agent"),
        });
      } catch (auditError) {
        console.error("Employee deletion audit failed", auditError);
      }

      return reply({ success: true, employee: archived, message: "Employee archived. Historical payroll and related records have been preserved, and portal access has been suspended." });
    }

    if (action === "invite_staff") {
      const staffId = Number(body.staff_id);
      const email = String(body.email || "").trim().toLowerCase();
      if (!Number.isSafeInteger(staffId) || staffId <= 0 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply({ error: "Select an employee and enter a valid email address." }, 400);
      }

      const { data: staff, error: staffError } = await admin
        .from("staff")
        .select("id,full_name,employee_number,email,status")
        .eq("id", staffId)
        .is("deleted_at", null)
        .single();
      if (staffError || !staff) return reply({ error: "Employee record not found." }, 404);
      if (staff.status !== "active") return reply({ error: "Only active employees can receive portal invitations." }, 400);

      const { data: existingLink, error: existingError } = await admin
        .from("personal_portal_accounts")
        .select("id")
        .eq("staff_id", staffId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existingLink) return reply({ error: "This employee already has a linked portal account." }, 409);

      const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: "http://127.0.0.1:5500/portal/dashboard.html"
      });
      if (inviteError || !inviteData.user) {
        return reply({ error: inviteError?.message || "Unable to send the invitation." }, 400);
      }

      const { error: updateError } = await admin.from("staff").update({ email }).eq("id", staffId);
      if (updateError) throw updateError;

      const { error: linkError } = await admin.from("personal_portal_accounts").insert({
        user_id: inviteData.user.id,
        staff_id: staffId,
        account_status: "active",
      });
      if (linkError) {
        console.error("Portal account link failed after invitation", linkError);
        return reply({ error: "Invitation was created, but linking the portal account failed. Contact an administrator before inviting again." }, 500);
      }

      return reply({ success: true, message: "Portal invitation sent and employee account linked.", email });
    }

    return reply({ error: "Unsupported staff action." }, 400);
  } catch (error) {
    console.error("staff-management error", error);
    return reply({ error: error instanceof Error ? error.message : "Unexpected server error." }, 500);
  }
});