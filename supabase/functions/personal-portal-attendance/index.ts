
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function kenyaDateTime() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const get = (key: string) => parts.find(p => p.type === key)!.value;

  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    timestamp: new Date().toISOString(),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return response({ error: "Method not allowed." }, 405);
  }

  try {
    const token = (req.headers.get("Authorization") || "")
      .replace(/^Bearer\s+/i, "").trim();

    if (!token) {
      return response({ error: "Authentication required." }, 401);
    }

    // Validate the signed access token using the project's current JWKS.
    // getUser(token) can fail for otherwise valid ES256 sessions after signing-key
    // rotation; getClaims verifies the JWT signature and issuer locally.
    const { data: verified, error: claimsError } = await admin.auth.getClaims(token);
    const subject = verified?.claims?.sub;
    if (claimsError || typeof subject !== "string" || !subject) {
      console.error("Attendance JWT verification failed", claimsError);
      return response({ error: "Your session could not be verified. Sign out and sign in again." }, 401);
    }
    const user = { id: subject, email: typeof verified.claims.email === "string" ? verified.claims.email : null };

    const { data: account, error: accountError } = await admin
      .from("personal_portal_accounts")
      .select("staff_id, account_status")
      .eq("user_id", user.id)
      .maybeSingle();

    if (accountError) throw accountError;

    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return response({ error: "Invalid request." }, 400);
    const action = body.action;
    const staffId = account?.staff_id ?? null;
    const employeeActions = ["my_attendance", "check_in", "check_out", "submit_correction"];

    // Employee actions require an active employee-linked portal account.
    // Management actions are authorised separately through role permissions.
    if (employeeActions.includes(action) &&
        (!account || account.account_status !== "active" || !staffId)) {
      return response({ error: "An active employee-linked portal account is required for this action." }, 403);
    }

    const now = kenyaDateTime();

    // Inactive former employees may still sign in and view historical records,
    // but cannot create or change attendance after their employment end date.
    if (["check_in", "check_out", "submit_correction", "submit_late_attendance"].includes(action)) {
      const { data: employment, error: employmentError } = await admin
        .from("staff").select("status,end_date").eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (employmentError) throw employmentError;
      if (!employment || String(employment.status || "").toLowerCase() !== "active" ||
          (employment.end_date && employment.end_date < now.date)) {
        return response({ error: "Your employee account is inactive. You can view past attendance, but cannot submit new attendance or corrections." }, 403);
      }
    }

    const recentShiftStartDate = new Date(Date.parse(now.date + "T00:00:00+03:00") - 86400000).toISOString().slice(0, 10);

    // A user-scoped client preserves auth.uid() for permission checks.
    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // EMPLOYEE: VIEW OWN ATTENDANCE
    if (action === "my_attendance") {
      const { data: employment, error: employmentError } = await admin
        .from("staff").select("status,end_date").eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (employmentError) throw employmentError;
      let attendanceQuery = admin.from("attendance")
        .select("id, date, check_in, check_out, status, notes, approval_notes, approved_at")
        .eq("staff_id", staffId);
      if (employment?.end_date) attendanceQuery = attendanceQuery.lte("date", employment.end_date);
      const { data, error } = await attendanceQuery.order("date", { ascending: false }).limit(90);
      if (error) throw error;
      return response({
        success: true,
        attendance: data || [],
        employment: { status: employment?.status || "inactive", end_date: employment?.end_date || null }
      });
    }

    // EMPLOYEE: CHECK IN
    if (action === "check_in") {
      // The daily submission window remains open through 23:59:59 EAT.
      // At 00:00 the Kenya-local attendance date rolls forward; overnight
      // check-outs remain handled separately by the check_out action.

      // Do not allow a second shift to start while a recent shift is still open.
      // This also prevents an overnight shift from being abandoned at midnight.
      const { data: openShift, error: openShiftError } = await admin
        .from("attendance")
        .select("id, date, check_in")
        .eq("staff_id", staffId)
        .not("check_in", "is", null)
        .gte("date", recentShiftStartDate)
        .is("check_out", null)
        .order("check_in", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (openShiftError) throw openShiftError;
      if (openShift) {
        return response({
          error: `You still have an open shift from ${openShift.date}. Check out of that shift before starting another.`,
          attendance_id: openShift.id,
        }, 409);
      }

      const { data: existing, error: lookupError } = await admin
        .from("attendance")
        .select("id, check_in")
        .eq("staff_id", staffId)
        .eq("date", now.date)
        .maybeSingle();

      if (lookupError) throw lookupError;

      if (existing) {
        return response({ error: "Attendance already exists for today." }, 409);
      }

      const { data, error } = await admin
        .from("attendance")
        .insert({
          staff_id: staffId,
          date: now.date,
          check_in: now.timestamp,
          status: "pending",
          submitted_at: now.timestamp,
          created_by: user.id,
        })
        .select()
        .single();

      if (error) {
        if (error.code === "23505") return response({ error: "Attendance already exists for today." }, 409);
        throw error;
      }

      const { error: auditError } = await admin.from("attendance_audit_log").insert({
        attendance_id: data.id,
        actor_id: user.id,
        action: "check_in",
        new_values: data,
        details: "Employee check-in",
      });
      if (auditError) {
        console.error("Check-in audit failure", auditError);
        return response({ error: "Check-in saved but audit logging failed. Contact an administrator before retrying.", attendance: data }, 500);
      }

      return response({ success: true, attendance: data });
    }

    // EMPLOYEE: CHECK OUT
    if (action === "check_out") {
      // Check-out is allowed after midnight for a valid overnight shift.
      // The daily 11:59 PM submission cut-off applies to starting today's
      // attendance, not to closing a shift that began before midnight.
      const { data: record, error: lookupError } = await admin
        .from("attendance")
        .select("*")
        .eq("staff_id", staffId)
        .not("check_in", "is", null)
        .gte("date", recentShiftStartDate)
        .is("check_out", null)
        .order("check_in", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (lookupError) throw lookupError;

      if (!record || !record.check_in) {
        return response({ error: "No open shift was found. Check in before checking out." }, 400);
      }

      if (new Date(now.timestamp).getTime() <= new Date(record.check_in).getTime()) {
        return response({ error: "Check-out time must be after check-in time." }, 400);
      }

      const { data, error } = await admin
        .from("attendance")
        .update({ check_out: now.timestamp })
        .eq("id", record.id)
        .is("check_out", null)
        .select()
        .single();

      if (error) {
        if (error.code === "PGRST116") return response({ error: "You have already checked out." }, 409);
        throw error;
      }

      const { error: auditError } = await admin.from("attendance_audit_log").insert({
        attendance_id: data.id,
        actor_id: user.id,
        action: "check_out",
        old_values: { check_out: null },
        new_values: { check_out: data.check_out },
        details: "Employee check-out",
      });
      if (auditError) {
        console.error("Check-out audit failure", auditError);
        return response({ error: "Check-out saved but audit logging failed. Contact an administrator before retrying.", attendance: data }, 500);
      }

      return response({ success: true, attendance: data });
    }

    // EMPLOYEE: REQUEST ATTENDANCE CORRECTION
    if (action === "submit_correction") {
      const attendanceId = Number(body.attendance_id);
      const reason = String(body.reason || "").trim();

      if (!Number.isSafeInteger(attendanceId) ||
          attendanceId <= 0 || !reason || reason.length > 2000) {
        return response({ error: "Attendance ID and reason are required." }, 400);
      }

      const parseTime = (value: unknown) => {
        if (value === null || value === undefined || value === "") return null;
        if (typeof value !== "string") throw new Error("INVALID_CORRECTION_TIME");

        // datetime-local returns YYYY-MM-DDTHH:mm with no timezone.
        // Treat that value as Kenya local time (UTC+03:00).
        const localMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
        if (localMatch) {
          const [, year, month, day, hour, minute] = localMatch;
          const localIso = `${year}-${month}-${day}T${hour}:${minute}:00+03:00`;
          const parsedLocal = Date.parse(localIso);
          if (!Number.isFinite(parsedLocal)) throw new Error("INVALID_CORRECTION_TIME");
          return new Date(parsedLocal).toISOString();
        }

        // Also accept an explicit timezone-aware ISO timestamp.
        const parsed = Date.parse(value);
        if (!Number.isFinite(parsed) || !/(Z|[+-]\d{2}:\d{2})$/.test(value)) {
          throw new Error("INVALID_CORRECTION_TIME");
        }
        return new Date(parsed).toISOString();
      };
      let requestedIn: string | null;
      let requestedOut: string | null;
      try { requestedIn = parseTime(body.requested_check_in); requestedOut = parseTime(body.requested_check_out); }
      catch { return response({ error: "Correction times must include a valid timezone." }, 400); }
      if (!requestedIn && !requestedOut) return response({ error: "Provide at least one corrected time." }, 400);
      if (requestedIn && requestedOut && requestedOut <= requestedIn) return response({ error: "Check-out must be after check-in." }, 400);

      const { data: record, error: lookupError } = await admin
        .from("attendance")
        .select("id, staff_id, date")
        .eq("id", attendanceId)
        .eq("staff_id", staffId)
        .maybeSingle();

      if (lookupError) throw lookupError;
      if (!record) return response({ error: "Attendance record not found." }, 404);
      const kenyaDate = (timestamp: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(timestamp));
      if ((requestedIn && kenyaDate(requestedIn) !== record.date) || (requestedOut && kenyaDate(requestedOut) !== record.date)) return response({ error: "Corrected times must fall on the attendance date (Kenya time)." }, 400);

      const { data, error } = await admin
        .from("attendance_correction_requests")
        .insert({
          attendance_id: attendanceId,
          staff_id: staffId,
          requested_by: user.id,
          requested_check_in: requestedIn,
          requested_check_out: requestedOut,
          reason,
        })
        .select()
        .single();

      if (error) {
        if (error.code === "23505") {
          return response({
            error: "A pending correction already exists for this attendance record."
          }, 409);
        }
        throw error;
      }

      return response({ success: true, correction: data });
    }

    // EMPLOYEE: SUBMIT A LATE / MISSED-DAY ATTENDANCE ENTRY.
    // The actual attendance date and times are employee-supplied claims;
    // submitted_at is always server-generated and the record remains pending
    // until an authorised manager reviews it.
    if (action === "submit_late_attendance") {
      const attendanceDate = String(body.date || "");
      const reason = String(body.reason || "").trim();
      const parseKenyaLocal = (value: unknown): string | null => {
        if (typeof value !== "string") return null;
        const match = value.match(/^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2})$/);
        if (!match) return null;
        const [, y, mo, d, h, mi] = match;
        const iso = `${y}-${mo}-${d}T${h}:${mi}:00+03:00`;
        const ms = Date.parse(iso);
        return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
      };
      if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(attendanceDate) ||
          !reason || reason.length < 5 || reason.length > 1000) {
        return response({ error: "Select the missed date and provide a reason of at least 5 characters." }, 400);
      }
      const checkIn = parseKenyaLocal(body.check_in);
      const checkOut = parseKenyaLocal(body.check_out);
      if (!checkIn || !checkOut || checkOut <= checkIn) {
        return response({ error: "Enter valid check-in and check-out times. Check-out must be after check-in." }, 400);
      }
      const kenyaDate = (timestamp: string) => new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
      }).format(new Date(timestamp));
      const dayAfter = new Date(Date.parse(attendanceDate + "T00:00:00+03:00") + 86400000);
      const latestAllowedDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
      }).format(dayAfter);
      if (kenyaDate(checkIn) !== attendanceDate ||
          ![attendanceDate, latestAllowedDate].includes(kenyaDate(checkOut))) {
        return response({ error: "Check-in must fall on the selected date; check-out may fall on that date or the following date for an overnight shift." }, 400);
      }
      if (Date.parse(checkOut) - Date.parse(checkIn) > 24 * 60 * 60 * 1000) {
        return response({ error: "A late attendance shift cannot exceed 24 hours." }, 400);
      }
      if (attendanceDate >= now.date) {
        return response({ error: "Use the normal check-in/check-out buttons for today. Late entries are only for previous dates." }, 400);
      }
      const { data: existing, error: lookupError } = await admin
        .from("attendance").select("id").eq("staff_id", staffId).eq("date", attendanceDate).maybeSingle();
      if (lookupError) throw lookupError;
      if (existing) {
        return response({ error: "An attendance record already exists for that date. Use the correction request instead." }, 409);
      }
      const { data, error } = await admin.from("attendance").insert({
        staff_id: staffId,
        date: attendanceDate,
        check_in: checkIn,
        check_out: checkOut,
        notes: `LATE SUBMISSION — ${reason}`,
        status: "pending",
        submitted_at: now.timestamp,
        created_by: user.id,
      }).select().single();
      if (error) {
        if (error.code === "23505") return response({ error: "An attendance record already exists for that date." }, 409);
        throw error;
      }
      const { error: auditError } = await admin.from("attendance_audit_log").insert({
        attendance_id: data.id,
        actor_id: user.id,
        action: "late_attendance_submitted",
        new_values: data,
        details: `Late attendance submitted for ${attendanceDate}. Reason: ${reason}`,
      });
      if (auditError) {
        console.error("Late attendance audit failure", auditError);
        return response({ error: "Late attendance was saved but audit logging failed. Contact an administrator before retrying.", attendance: data }, 500);
      }
      return response({ success: true, attendance: data });
    }

    // MANAGEMENT: CENTRAL APPROVAL QUEUE (Finance workspace).
    if (action === "approval_queue") {
      const { data: permitted, error: permissionError } = await userClient.rpc("portal_management_has_permission", {
        p_module: "Attendance", p_permission: "approve",
      });
      if (permissionError) throw permissionError;
      if (!permitted) return response({ error: "Attendance approval permission required." }, 403);
      const [attendanceResult, correctionResult] = await Promise.all([
        admin.from("attendance").select("id,staff_id,date,check_in,check_out,status,notes,submitted_at,created_at")
          .in("status", ["pending","late_pending_approval"]).order("date", {ascending:false}).limit(500),
        admin.from("attendance_correction_requests").select("id,attendance_id,staff_id,requested_check_in,requested_check_out,reason,status,created_at")
          .eq("status","pending").order("created_at",{ascending:false}).limit(300),
      ]);
      if (attendanceResult.error || correctionResult.error) throw attendanceResult.error || correctionResult.error;
      const ids = [...new Set([...(attendanceResult.data||[]),...(correctionResult.data||[])].map((r:any)=>r.staff_id).filter(Boolean))];
      const {data: staffRows,error: staffError}=ids.length
        ? await admin.from("staff").select("id,employee_number,full_name").in("id",ids)
        : {data:[],error:null};
      if(staffError) throw staffError;
      const byId=new Map((staffRows||[]).map((x:any)=>[Number(x.id),x]));
      return response({
        success:true,
        attendance:(attendanceResult.data||[]).map((r:any)=>({...r,staff:byId.get(Number(r.staff_id))||null})),
        corrections:(correctionResult.data||[]).map((r:any)=>({...r,staff:byId.get(Number(r.staff_id))||null})),
      });
    }

    // MANAGEMENT: ADMINISTRATOR RECORDS AN EMPLOYEE CHECK-IN OR CHECK-OUT.
    if (action === "admin_record_attendance") {
      const { data: permitted, error: permissionError } = await userClient.rpc("portal_management_has_permission", {
        p_module: "Attendance", p_permission: "approve",
      });
      if (permissionError) throw permissionError;
      if (!permitted) return response({ error: "Attendance management permission required." }, 403);
      const targetStaffId=Number(body.staff_id);
      const operation=String(body.operation||"");
      if(!Number.isSafeInteger(targetStaffId)||targetStaffId<=0||!["check_in","check_out"].includes(operation))
        return response({error:"Select an employee and choose check-in or check-out."},400);
      const {data: target,error: targetError}=await admin.from("staff")
        .select("id,full_name,status,start_date,end_date").eq("id",targetStaffId).is("deleted_at",null).maybeSingle();
      if(targetError) throw targetError;
      if(!target || String(target.status||"").toLowerCase()!=="active") return response({error:"Only active employees can be checked in or out."},404);
      if((target.start_date && target.start_date>now.date)||(target.end_date && target.end_date<now.date))
        return response({error:"This employee is outside their recorded employment dates."},400);
      if(operation==="check_in"){
        const {data: existing,error: existingError}=await admin.from("attendance").select("id")
          .eq("staff_id",targetStaffId).eq("date",now.date).maybeSingle();
        if(existingError) throw existingError;
        if(existing) return response({error:"An attendance record already exists for this employee today."},409);
        const {data: open,error: openError}=await admin.from("attendance").select("id,date")
          .eq("staff_id",targetStaffId).not("check_in","is",null).gte("date",recentShiftStartDate).is("check_out",null).limit(1).maybeSingle();
        if(openError) throw openError;
        if(open) return response({error:"This employee already has an open attendance shift."},409);
        const {data: created,error}=await admin.from("attendance").insert({
          staff_id:targetStaffId,date:now.date,check_in:now.timestamp,status:"pending",
          submitted_at:now.timestamp,created_by:user.id,
          notes:"Administrator-recorded check-in. Awaiting approval in Finance Approval Centre.",
        }).select().single();
        if(error) throw error;
        const {error:auditError}=await admin.from("attendance_audit_log").insert({
          attendance_id:created.id,actor_id:user.id,action:"administrator_check_in",
          new_values:created,details:"Administrator recorded employee check-in; record remains pending approval.",
        });
        if(auditError) throw auditError;
        return response({success:true,attendance:created,employee:target,message:"Check-in recorded and sent to Finance Approval Centre."});
      }
      const {data: open,error: openError}=await admin.from("attendance").select("*")
        .eq("staff_id",targetStaffId).not("check_in","is",null).gte("date",recentShiftStartDate).is("check_out",null).order("check_in",{ascending:false}).limit(1).maybeSingle();
      if(openError) throw openError;
      if(!open || !open.check_in) return response({error:"No open attendance shift was found for this employee."},409);
      if(Date.parse(now.timestamp)<=Date.parse(open.check_in)) return response({error:"Check-out must be after check-in."},400);
      const {data: updated,error}=await admin.from("attendance").update({check_out:now.timestamp})
        .eq("id",open.id).is("check_out",null).select().single();
      if(error) throw error;
      const {error:auditError}=await admin.from("attendance_audit_log").insert({
        attendance_id:updated.id,actor_id:user.id,action:"administrator_check_out",
        old_values:{check_out:null},new_values:{check_out:updated.check_out},
        details:"Administrator recorded employee check-out; attendance remains pending approval.",
      });
      if(auditError) throw auditError;
      return response({success:true,attendance:updated,employee:target,message:"Check-out recorded. Attendance remains subject to approval in Finance Approval Centre."});
    }

    // MANAGEMENT: ADMINISTRATOR MARKS AN EMPLOYEE ABSENT FOR A SELECTED DATE.
    if (action === "admin_mark_absent") {
      const { data: permitted, error: permissionError } = await userClient.rpc("portal_management_has_permission", {
        p_module: "Attendance", p_permission: "approve",
      });
      if (permissionError) throw permissionError;
      if (!permitted) return response({ error: "Attendance management permission required." }, 403);
      const targetStaffId = Number(body.staff_id);
      const requestedDate = String(body.date || "");
      if (!Number.isSafeInteger(targetStaffId) || targetStaffId <= 0 ||
          !/^\\d{4}-\\d{2}-\\d{2}$/.test(requestedDate)) {
        return response({ error: "Select an employee and a valid attendance date." }, 400);
      }
      const { data: target, error: targetError } = await admin.from("staff")
        .select("id,full_name,status,start_date,end_date")
        .eq("id", targetStaffId).is("deleted_at", null).maybeSingle();
      if (targetError) throw targetError;
      if (!target || String(target.status || "").toLowerCase() !== "active")
        return response({ error: "Only active employees can be marked absent." }, 404);
      if ((target.start_date && target.start_date > requestedDate) || (target.end_date && target.end_date < requestedDate))
        return response({ error: "This employee is outside their recorded employment dates for the selected date." }, 400);
      const { data: existing, error: existingError } = await admin.from("attendance")
        .select("id,status").eq("staff_id", targetStaffId).eq("date", requestedDate).maybeSingle();
      if (existingError) throw existingError;
      if (existing) return response({ error: "An attendance record already exists for this employee on the selected date. Refresh the records instead of creating a duplicate." }, 409);
      const { data: created, error: createError } = await admin.from("attendance").insert({
        staff_id: targetStaffId, date: requestedDate, check_in: null, check_out: null,
        status: "absent", submitted_at: now.timestamp, created_by: user.id,
        notes: "Marked absent by an administrator.",
        approval_notes: "Administrator-recorded absence.",
      }).select().single();
      if (createError) throw createError;
      const { error: auditError } = await admin.from("attendance_audit_log").insert({
        attendance_id: created.id, actor_id: user.id, action: "administrator_mark_absent",
        new_values: created, details: "Administrator marked employee absent for " + requestedDate + ".",
      });
      if (auditError) throw auditError;
      return response({ success: true, attendance: created, employee: target, message: target.full_name + " marked absent for " + requestedDate + "." });
    }

    // MANAGEMENT: TEAM ATTENDANCE
    if (action === "team_attendance") {
      const { data: permitted, error: permissionError } =
        await userClient.rpc("portal_management_can_view", {
          p_module: "Attendance",
        });

      if (permissionError) throw permissionError;
      if (!permitted) return response({ error: "Permission denied." }, 403);

      const requestedDate = String(body.date || now.date);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
        return response({ error: "Invalid date." }, 400);
      }

      const { data, error } = await admin
        .from("attendance")
        .select("id, staff_id, date, check_in, check_out, status, notes, approved_at, approval_notes")
        .eq("date", requestedDate)
        .order("staff_id");

      if (error) throw error;
      const ids = [...new Set((data || []).map((r: any) => r.staff_id).filter(Boolean))];
      const { data: staffRows, error: staffError } = ids.length
        ? await admin.from("staff").select("id, employee_number, full_name, role").in("id", ids)
        : { data: [], error: null };
      if (staffError) throw staffError;
      const staffById = new Map((staffRows || []).map((x: any) => [x.id, x]));
      const enriched = (data || []).map((r: any) => ({ ...r, staff: staffById.get(r.staff_id) || null }));
      return response({ success: true, attendance: enriched });
    }

    // MANAGEMENT: VIEW CORRECTION REQUESTS
    if (action === "pending_corrections") {
      const { data: permitted, error: permissionError } =
        await userClient.rpc("portal_management_can_view", {
          p_module: "Attendance",
        });

      if (permissionError) throw permissionError;
      if (!permitted) return response({ error: "Permission denied." }, 403);

      const { data, error } = await admin
        .from("attendance_correction_requests")
        .select("*")
        .eq("status", "pending")
        .order("created_at", { ascending: true });

      if (error) throw error;
      const ids = [...new Set((data || []).map((r: any) => r.staff_id).filter(Boolean))];
      const { data: staffRows, error: staffError } = ids.length
        ? await admin.from("staff").select("id, employee_number, full_name, role").in("id", ids)
        : { data: [], error: null };
      if (staffError) throw staffError;
      const staffById = new Map((staffRows || []).map((x: any) => [x.id, x]));
      const enriched = (data || []).map((r: any) => ({ ...r, staff: staffById.get(r.staff_id) || null }));
      return response({ success: true, corrections: enriched });
    }

    // MANAGEMENT: REVIEW AN ORDINARY ATTENDANCE RECORD.
    if (action === "review_attendance") {
      const attendanceId = Number(body.attendance_id);
      const decision = String(body.decision || "");
      const reviewNotes = String(body.review_notes || "").trim();
      if (!Number.isSafeInteger(attendanceId) || attendanceId <= 0 ||
          !["approved", "rejected"].includes(decision) || reviewNotes.length > 2000) {
        return response({ error: "Invalid attendance review details." }, 400);
      }
      const { data, error } = await userClient.rpc("review_attendance_record", {
        p_attendance_id: attendanceId,
        p_decision: decision,
        p_review_notes: reviewNotes || null,
      });
      if (error) {
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "40001" ? 409 : 400;
        return response({ error: error.message || "Attendance review failed." }, status);
      }

      // Notify the employee after the transactional review and audit have succeeded.
      const { data: reviewedRecord, error: recordError } = await admin
        .from("attendance")
        .select("id, staff_id, date, status, approval_notes")
        .eq("id", attendanceId)
        .single();
      if (recordError) throw recordError;

      const { data: employeeAccount, error: employeeAccountError } = await admin
        .from("personal_portal_accounts")
        .select("user_id")
        .eq("staff_id", reviewedRecord.staff_id)
        .eq("account_status", "active")
        .maybeSingle();
      if (employeeAccountError) throw employeeAccountError;

      if (employeeAccount?.user_id) {
        const rejected = decision === "rejected";
        const title = rejected ? "Attendance rejected" : "Attendance approved";
        const bodyText = rejected
          ? `Your attendance for ${reviewedRecord.date} was rejected. Reason: ${reviewedRecord.approval_notes || reviewNotes}`
          : `Your attendance for ${reviewedRecord.date} has been approved.`;
        const { error: notificationError } = await admin.from("notifications").insert({
          kind: rejected ? "attendance_rejected" : "attendance_approved",
          severity: rejected ? "warning" : "success",
          title,
          body: bodyText,
          link_view: "attendance",
          link_ref: String(attendanceId),
          dedupe_key: `attendance-review-${attendanceId}-${decision}`,
          recipient_user_id: employeeAccount.user_id,
          created_by: user.id,
          metadata: {
            attendance_id: attendanceId,
            attendance_date: reviewedRecord.date,
            decision,
            rejection_reason: rejected ? reviewedRecord.approval_notes : null,
          },
        });
        if (notificationError) {
          console.error("Attendance notification insert failed", notificationError);
          return response({
            success: true,
            notification_sent: false,
            warning: "Attendance was reviewed and audited, but the employee notification could not be saved.",
            review: data,
          });
        }
      }

      return response({ ...(data || { success: true }), notification_sent: !!employeeAccount?.user_id });
    }

    // MANAGEMENT: REVIEW A CORRECTION. The database RPC performs
    // permission validation, row locking, update and audit insert atomically.
    if (action === "review_correction") {
      const requestId = Number(body.request_id);
      const decision = String(body.decision || "");
      const reviewNotes = String(body.review_notes || "").trim();
      if (!Number.isSafeInteger(requestId) || requestId <= 0 ||
          !["approved", "rejected"].includes(decision) || reviewNotes.length > 2000) {
        return response({ error: "Invalid correction review details." }, 400);
      }
      const { data, error } = await userClient.rpc("review_attendance_correction", {
        p_request_id: requestId,
        p_decision: decision,
        p_review_notes: reviewNotes || null,
      });
      if (error) {
        const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "40001" ? 409 : 400;
        return response({ error: error.message || "Correction review failed." }, status);
      }
      return response(data || { success: true });
    }

    return response({ error: "Unknown attendance action." }, 400);

  } catch (error) {
    console.error("Attendance function error:", error);
    return response({ error: "Unable to process attendance request." }, 500);
  }
});
