
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

function getServiceKey(): string {
  const direct = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (direct) return direct;

  const secrets = Deno.env.get("SUPABASE_SECRET_KEYS");

  if (secrets) {
    try {
      const parsed = JSON.parse(secrets);

      if (typeof parsed === "string") return parsed;

      if (Array.isArray(parsed)) {
        const match = parsed.find((item) =>
          item?.name === "service_role" ||
          item?.name === "service_role_key" ||
          item?.type === "service_role"
        );

        if (match?.value) return match.value;
        if (match?.api_key) return match.api_key;
      }

      if (typeof parsed === "object" && parsed !== null) {
        const candidates = [
          parsed.service_role,
          parsed.service_role_key,
          parsed.SUPABASE_SERVICE_ROLE_KEY,
          parsed.secret_key,
        ];

        const match = candidates.find(
          (value) => typeof value === "string" && value.length > 20
        );

        if (match) return match;
      }
    } catch {
      // The secret may not be JSON.
    }
  }

  throw new Error("Supabase service key is not configured.");
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");

if (!SUPABASE_URL) {
  throw new Error("SUPABASE_URL is not configured.");
}

const SERVICE_KEY = getServiceKey();

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "").trim();

    if (!token) {
      return jsonResponse({ error: "Authentication is required." }, 401);
    }

    // Verify the signed-in user.
    const { data: authData, error: authError } =
      await admin.auth.getUser(token);

    if (authError || !authData.user) {
      return jsonResponse({ error: "Invalid or expired session." }, 401);
    }

    const user = authData.user;

    // Only active personal portal accounts can use this function.
    const { data: account, error: accountError } = await admin
      .from("personal_portal_accounts")
      .select("id, staff_id, investor_id, funder_id, account_status, created_at")
      .eq("user_id", user.id)
      .maybeSingle();

    if (accountError) {
      console.error("Portal account lookup:", accountError);
      return jsonResponse({ error: "Unable to verify portal access." }, 500);
    }

    if (!account || account.account_status !== "active") {
      return jsonResponse(
        { error: "Your personal portal account is not active." },
        403
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    // ==========================================
    // PORTAL ACCESS CLASSIFICATION
    // ==========================================

    if (action === "portal_access") {
      if (!account.staff_id && !account.investor_id && !account.funder_id) {
        return jsonResponse({ error: "Your account has no employee or investor classification." }, 403);
      }
      return jsonResponse({
        success: true,
        account: {
          staff_id: account.staff_id,
          investor_id: account.investor_id,
          funder_id: account.funder_id,
          account_status: account.account_status,
        },
      });
    }

    // ==========================================
    // EMPLOYEE DASHBOARD SUMMARY
    // ==========================================

    if (action === "employee_dashboard") {
      if (!account.staff_id) {
        return jsonResponse({ success: true, staff: null, attendance: [], tasks: [], leave_requests: [] });
      }

      const [staffResult, attendanceResult, tasksResult, leaveResult] = await Promise.all([
        admin.from("staff")
          .select("id, employee_number, full_name, role, phone, email, status, start_date, end_date, annual_leave_days")
          .eq("id", account.staff_id)
          .maybeSingle(),
        admin.from("attendance")
          .select("id, date, check_in, check_out, notes")
          .eq("staff_id", account.staff_id)
          .order("date", { ascending: false })
          .limit(500),
        admin.from("task_assignments")
          .select("id,assignment_state,progress_pct,assigned_at,tasks(id,title,priority,status,progress_pct,deadline,assignment_mode,service_status)")
          .eq("staff_id", account.staff_id)
          .order("assigned_at", { ascending: false })
          .limit(500),
        admin.from("leave_requests")
          .select("id, leave_type, start_date, end_date, days, status")
          .eq("staff_id", account.staff_id)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);

      if (staffResult.error || attendanceResult.error || tasksResult.error || leaveResult.error) {
        console.error("Employee dashboard:", staffResult.error, attendanceResult.error, tasksResult.error, leaveResult.error);
        return jsonResponse({ error: "Unable to load your employee dashboard." }, 500);
      }

      return jsonResponse({
        success: true,
        staff: staffResult.data || null,
        attendance: (attendanceResult.data || []).filter((row: any) =>
          !staffResult.data?.end_date || String(row.date) <= String(staffResult.data.end_date)
        ),
        tasks: (tasksResult.data || []).map((assignment: any) => ({ ...assignment.tasks, assignment_id: assignment.id, assignment_state: assignment.assignment_state, assignment_progress_pct: assignment.progress_pct })).filter((task: any) => task && task.id),
        leave_requests: leaveResult.data || [],
      });
    }

    // ==========================================
    // EMPLOYEE DEDUCTION HISTORY (READ ONLY)
    // ==========================================

    if (action === "employee_deductions") {
      if (!account.staff_id) {
        return jsonResponse({ success: false, error: "This section is only available to employee accounts." }, 403);
      }

      // Resolve the employee from the authenticated user's active portal account.
      // Never accept a staff_id supplied by the browser.
      const { data: employee, error: employeeError } = await admin
        .from("staff")
        .select("id, full_name, employee_number")
        .eq("id", account.staff_id)
        .maybeSingle();

      if (employeeError || !employee) {
        console.error("Employee deduction profile:", employeeError);
        return jsonResponse({ error: "Unable to verify your employee profile." }, 404);
      }

      const { data: rows, error: deductionsError } = await admin
        .from("staff_salary_deductions")
        .select("id, amount, reason, deduction_type, effective_period, status, created_at, applied_at, mpesa_reference, entry_method, mpesa_date, applied_payroll_item_id, cancelled_at, cancellation_reason")
        .eq("staff_id", account.staff_id)
        .order("created_at", { ascending: false })
        .limit(1000);

      if (deductionsError) {
        console.error("Employee deduction history:", deductionsError);
        return jsonResponse({ error: "Unable to load your deduction history." }, 500);
      }

      const deductions = (rows || []).map((row: any) => ({
        id: row.id,
        date: row.mpesa_date || row.created_at,
        reason: row.reason,
        amount: Number(row.amount || 0),
        mpesa_reference: row.mpesa_reference || null,
        entry_source: String(row.entry_method || "").toLowerCase() === "mpesa" ? "M-Pesa" : "Manual Entry",
        status: row.status,
        deduction_type: row.deduction_type,
        effective_period: row.effective_period,
        applied_at: row.applied_at,
        is_cancelled: Boolean(row.cancelled_at) || String(row.status || "").toLowerCase() === "cancelled",
      }));

      const total = deductions
        .filter((row: any) => !row.is_cancelled)
        .reduce((sum: number, row: any) => sum + row.amount, 0);

      return jsonResponse({
        success: true,
        employee,
        deductions,
        total_deductions: Math.round((total + Number.EPSILON) * 100) / 100,
        record_count: deductions.length,
      });
    }

    // ==========================================
    // INVESTOR DASHBOARD SUMMARY
    // ==========================================

    if (action === "investor_dashboard") {
      if (!account.investor_id) {
        if(!account.funder_id)return jsonResponse({ success: true, investor: null, investments: [], transactions: [] });
        const {data:funderProfile,error:funderError}=await admin.from("funding_parties").select("id,legal_name,status,created_at").eq("id",account.funder_id).maybeSingle();
        if(funderError||!funderProfile)return jsonResponse({error:"Your funding profile is not available."},404);
        return jsonResponse({success:true,investor:{id:null,name:funderProfile.legal_name,investor_number:"SHORT-TERM",equity:0,status:funderProfile.status,joined_date:funderProfile.created_at},investments:[],transactions:[],funder_only:true});
      }

      const investorId = Number(account.investor_id);
      const [investorResult, investmentsResult, transactionsResult] = await Promise.all([
        admin.from("investors")
          .select("id, name, investor_number, equity, status, joined_date")
          .eq("id", investorId)
          .is("deleted_at", null)
          .maybeSingle(),
        admin.from("investments")
          .select("id, date, amount, type, reference")
          .eq("investor_id", investorId)
          .is("deleted_at", null)
          .order("date", { ascending: false })
          .limit(500),
        admin.from("share_transactions")
          .select("id, date, action, delta, equity_after, reference")
          .eq("investor_id", investorId)
          .order("date", { ascending: false })
          .limit(500),
      ]);

      if (investorResult.error || investmentsResult.error || transactionsResult.error) {
        console.error("Investor dashboard:", investorResult.error, investmentsResult.error, transactionsResult.error);
        return jsonResponse({ error: "Unable to load your investor dashboard." }, 500);
      }

      if (account.investor_id && !investorResult.data) {
        return jsonResponse({ error: "Your investor record is not available." }, 404);
      }

      return jsonResponse({
        success: true,
        investor: investorResult.data || null,
        investments: investmentsResult.data || [],
        transactions: transactionsResult.data || [],
      });
    }

    // ==========================================
    // PERSONAL PROFILE
    // ==========================================

    if (action === "profile") {
      const [staffResult, investorResult] = await Promise.all([
        account.staff_id
          ? admin.from("staff")
              .select("id, employee_number, full_name, role, phone, email, national_id, address, salary, payment_method, payment_details, start_date, end_date, status, annual_leave_days, location_id, notes")
              .eq("id", account.staff_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        account.investor_id
          ? admin.from("investors")
              .select("id, name, investor_number, phone, email, id_number, address, equity, status, joined_date")
              .eq("id", account.investor_id)
              .is("deleted_at", null)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (staffResult.error || investorResult.error) {
        console.error("Personal profile:", staffResult.error, investorResult.error);
        return jsonResponse({ error: "Unable to load your personal profile." }, 500);
      }

      return jsonResponse({
        success: true,
        account: {
          account_status: account.account_status,
          created_at: account.created_at || null,
        },
        user: {
          id: user.id,
          email: user.email || null,
          full_name: user.user_metadata?.full_name || null,
        },
        staff: staffResult.data || null,
        investor: investorResult.data || null,
      });
    }

    // ====================
    // EMPLOYEE EARNINGS PERIOD (PERSONAL ONLY)
    if (action === "employee_earnings") {
      if (!account.staff_id) return jsonResponse({ success: true, staff: null, attendance: [], leave_requests: [], overtime: [], daily_ledger: [] });
      const period = String(body?.period || "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return jsonResponse({ error: "A valid YYYY-MM payroll period is required." }, 400);
      const [year, month] = period.split("-").map(Number);
      const startDate = `${period}-01`;
      const endDate = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
      const todayKenya = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const requestedAsOf = String(body?.as_of || todayKenya);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedAsOf) || requestedAsOf < startDate || requestedAsOf > endDate) {
        return jsonResponse({ error: "Choose an as-at date within the selected payroll month." }, 400);
      }
      const asOf = requestedAsOf > todayKenya ? todayKenya : requestedAsOf;
      const [staffResult, attendanceResult, leaveResult, overtimeResult, deductionsResult, advancesResult, holidayResult, overrideResult, salaryHistoryResult, leavePolicyResult] = await Promise.all([
        admin.from("staff").select("id, employee_number, full_name, salary, start_date, end_date, status, annual_leave_days").eq("id", account.staff_id).maybeSingle(),
        admin.from("attendance").select("id, date, check_in, check_out, status, approval_notes, submitted_at, approved_at").eq("staff_id", account.staff_id).gte("date", startDate).lte("date", endDate).order("date", { ascending: false }),
        admin.from("leave_requests").select("id, leave_type, start_date, end_date, days, status, notes, rejection_reason").eq("staff_id", account.staff_id).eq("status", "approved").is("cancelled_at", null).lte("start_date", endDate).gte("end_date", startDate).order("start_date", { ascending: false }),
        admin.from("overtime_entries").select("id, period, hours, rate_per_hour, amount, status, reason").eq("staff_id", account.staff_id).eq("period", period).order("created_at", { ascending: false }),
        admin.from("staff_salary_deductions").select("id, amount, reason, deduction_type, effective_period, status, created_at, applied_at").eq("staff_id", account.staff_id).neq("status", "cancelled").order("created_at", { ascending: false }).limit(200),
        admin.from("staff_salary_advances").select("id,request_amount,approved_amount,reason,request_period,status,requested_at,reviewed_at,decision_reason,granted_at,deducted_at").eq("staff_id", account.staff_id).order("requested_at", { ascending: false }).limit(100),
        admin.from("payroll_public_holidays").select("holiday_date,holiday_name").eq("country_code", "KE").is("region", null).eq("is_active", true).gte("holiday_date", startDate).lte("holiday_date", endDate),
        admin.from("payroll_day_overrides").select("pay_date,treatment,reason,status").eq("staff_id", account.staff_id).eq("status", "approved").gte("pay_date", startDate).lte("pay_date", endDate),
        admin.from("staff_salary_history").select("monthly_salary,effective_from,effective_to").eq("staff_id", account.staff_id).lte("effective_from", endDate).or(`effective_to.is.null,effective_to.gte.${startDate}`).order("effective_from", { ascending: true }),
        admin.from("payroll_leave_pay_policies").select("leave_type,is_paid,paid_day_limit,effective_from,effective_to,requires_adviser_review").eq("is_active", true).lte("effective_from", endDate).or(`effective_to.is.null,effective_to.gte.${startDate}`),
      ]);
      const queryErrors = [staffResult.error, attendanceResult.error, leaveResult.error, overtimeResult.error, deductionsResult.error, advancesResult.error, holidayResult.error, overrideResult.error, salaryHistoryResult.error, leavePolicyResult.error].filter(Boolean);
      if (queryErrors.length) {
        console.error("Employee earnings ledger queries:", queryErrors);
        return jsonResponse({ error: "Unable to load your earnings records." }, 500);
      }
      const staff = staffResult.data;
      if (!staff) return jsonResponse({ success: true, staff: null, attendance: [], leave_requests: [], overtime: [], daily_ledger: [] });
      const attendance = attendanceResult.data || [];
      const leaveRequests = leaveResult.data || [];
      const holidays = holidayResult.data || [];
      const overrides = overrideResult.data || [];
      const salaryHistory = salaryHistoryResult.data || [];
      const leavePolicies = leavePolicyResult.data || [];
      const attendanceByDate = new Map(attendance.map((x: any) => [x.date, x]));
      const holidayByDate = new Map(holidays.map((x: any) => [x.holiday_date, x.holiday_name]));
      const overrideByDate = new Map(overrides.map((x: any) => [x.pay_date, x]));
      const leavePaidUsage = new Map<number, number>();
      const ledger: any[] = [];
      const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const eligibleFrom = staff.start_date && staff.start_date > startDate ? staff.start_date : startDate;
      const eligibleTo = staff.end_date && staff.end_date < endDate ? staff.end_date : endDate;
      const monthDates: string[] = [];
      for (let day = 1; day <= monthDays; day++) monthDates.push(`${period}-${String(day).padStart(2,"0")}`);
      let earnedToDate = 0;
      let approvedAttendanceDays = 0, paidSundays = 0, paidPublicHolidays = 0, paidLeaveDays = 0, unpaidAbsences = 0, pendingAttendance = 0;
      let projectedRemainder = 0;
      for (const date of monthDates) {
        if (date < eligibleFrom || date > eligibleTo) continue;
        const attendanceRow: any = attendanceByDate.get(date);
        const override: any = overrideByDate.get(date);
        const leave: any = leaveRequests.find((x: any) => date >= x.start_date && date <= x.end_date);
        const d = new Date(date + "T00:00:00Z");
        const sunday = d.getUTCDay() === 0;
        const holidayName = holidayByDate.get(date) || null;
        const isHoliday = Boolean(holidayName);
        const salaryRecord: any = [...salaryHistory].reverse().find((x: any) => x.effective_from <= date && (!x.effective_to || x.effective_to >= date));
        const monthlySalary = salaryRecord ? Number(salaryRecord.monthly_salary) : Number(staff.salary || 0);
        const dailyRate = monthlySalary / monthDays;
        const policy: any = leave ? leavePolicies.filter((x: any) => x.leave_type.toLowerCase() === String(leave.leave_type).toLowerCase() && x.effective_from <= date && (!x.effective_to || x.effective_to >= date)).sort((a: any,b: any)=>b.effective_from.localeCompare(a.effective_from))[0] : null;
        let leavePaid = false;
        if (leave && policy?.is_paid) {
          const used = leavePaidUsage.get(Number(leave.id)) || 0;
          leavePaid = policy.paid_day_limit == null || sunday || isHoliday || used < Number(policy.paid_day_limit);
          if (leavePaid && !sunday && !isHoliday) leavePaidUsage.set(Number(leave.id), used + 1);
        }
        let isPaid = false, reason = "Unpaid / no approved paid record", category = "unpaid_absence";
        if (override?.treatment === "unpaid_absence") { isPaid = false; reason = override.reason || "Authorised unpaid absence"; category = "unpaid_absence"; }
        else if (override?.treatment === "paid") { isPaid = true; reason = override.reason || "Authorised paid day"; category = "paid_override"; }
        else if (sunday) { isPaid = true; reason = "Paid Sunday rest day"; category = "sunday"; }
        else if (isHoliday) { isPaid = true; reason = holidayName; category = "public_holiday"; }
        else if (leave) { isPaid = leavePaid; reason = leavePaid ? `Approved paid ${leave.leave_type} leave` : `Approved unpaid ${leave.leave_type} leave`; category = leavePaid ? "paid_leave" : "unpaid_leave"; }
        else if (attendanceRow?.status === "approved") { isPaid = true; reason = "Approved attendance"; category = "attendance"; }
        else if (attendanceRow && ["pending","late_pending_approval"].includes(attendanceRow.status)) { category = "pending_attendance"; reason = "Pending approval — excluded from earnings"; pendingAttendance++; }
        const amount = isPaid ? dailyRate : 0;
        if (date <= asOf) {
          earnedToDate += amount;
          if (category === "attendance") approvedAttendanceDays++;
          if (category === "sunday") paidSundays++;
          if (category === "public_holiday") paidPublicHolidays++;
          if (category === "paid_leave") paidLeaveDays++;
          if (category === "unpaid_absence" || category === "unpaid_leave") unpaidAbsences++;
          ledger.push({ date, category, reason, monthly_salary: monthlySalary, daily_rate: dailyRate, amount, cumulative: earnedToDate, attendance_status: attendanceRow?.status || null, submitted_at: attendanceRow?.submitted_at || null, approved_at: attendanceRow?.approved_at || null });
        } else if (date <= todayKenya) {
          // When the selected as-at date is historical, include the known actual
          // result from the rest of the elapsed month in the month-end projection.
          if (isPaid) projectedRemainder += amount;
        } else {
          // Projection assumes attendance on future ordinary working days;
          // Sundays/public holidays remain paid, and approved leave/overrides retain configured treatment.
          const isWorkingDay = !sunday && !isHoliday;
          if (isPaid || (isWorkingDay && !leave && !override)) projectedRemainder += dailyRate;
        }
      }
      const projectedMonthly = earnedToDate + projectedRemainder;
      const approvedWorkDays = approvedAttendanceDays;
      const currentAdvance = (advancesResult.data || []).find((x: any) => x.request_period === todayKenya.slice(0, 7));
      return jsonResponse({
        success: true, staff, attendance, leave_requests: leaveRequests, overtime: overtimeResult.data || [],
        deductions: deductionsResult.data || [], advances: advancesResult.data || [],
        daily_ledger: ledger, earnings_summary: {
          period, as_of: asOf, calendar_days: monthDays, daily_rate: Number(staff.salary || 0) / monthDays,
          approved_paid_days: ledger.filter((x: any) => x.amount > 0).length,
          approved_attendance_days: approvedAttendanceDays, paid_sundays: paidSundays,
          paid_public_holidays: paidPublicHolidays, paid_leave_days: paidLeaveDays,
          unpaid_absences: unpaidAbsences, pending_attendance: pendingAttendance,
          earnings_to_date: Math.round(earnedToDate), projected_monthly_earnings: Math.round(projectedMonthly),
          projection_note: "Projection assumes attendance on remaining ordinary working days and applies recorded approved leave, holidays and overrides. It is not a final payroll amount."
        },
        advance_eligibility: { eligible: approvedWorkDays >= 15 && !currentAdvance, approved_work_days: approvedWorkDays, required_work_days: 15, request_period: todayKenya.slice(0, 7), existing_request_status: currentAdvance?.status || null }
      });
    }

    // EMPLOYEE SALARY ADVANCE REQUEST (employee identity and eligibility are server-derived)
    if (action === "submit_salary_advance") {
      if (!account.staff_id) return jsonResponse({ error: "This account is not linked to an employee record." }, 403);
      const amount = Number(body?.amount);
      const reason = String(body?.reason || "").trim();
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) return jsonResponse({ error: "Enter a valid advance amount greater than zero." }, 400);
      if (reason.length < 3 || reason.length > 500) return jsonResponse({ error: "Enter a reason between 3 and 500 characters." }, 400);
      const { data: staff, error: staffError } = await admin.from("staff").select("id,status,salary").eq("id", account.staff_id).is("deleted_at", null).maybeSingle();
      if (staffError) throw staffError;
      if (!staff || staff.status !== "active") return jsonResponse({ error: "Only active employees can request an advance." }, 403);
      const todayKenya = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      const period = todayKenya.slice(0, 7);
      const monthStart = period + "-01";
      const { data: days, error: daysError } = await admin.from("attendance").select("date").eq("staff_id", account.staff_id).eq("status", "approved").gte("date", monthStart).lte("date", todayKenya);
      if (daysError) throw daysError;
      const workedDays = new Set((days || []).map((x: any) => x.date)).size;
      if (workedDays < 15) return jsonResponse({ error: "You need at least 15 approved working days this month before requesting a salary advance.", eligible: false, approved_work_days: workedDays, required_work_days: 15 }, 403);
      if (staff.salary != null && amount > Number(staff.salary)) return jsonResponse({ error: "The requested advance cannot exceed your basic monthly salary." }, 400);
      const { data: existing, error: existingError } = await admin.from("staff_salary_advances").select("id,status").eq("staff_id", account.staff_id).eq("request_period", period).maybeSingle();
      if (existingError) throw existingError;
      if (existing) return jsonResponse({ error: "You have already submitted a salary advance request for this month.", existing_request_status: existing.status }, 409);
      const { data, error } = await admin.from("staff_salary_advances").insert({ staff_id: account.staff_id, request_amount: amount, reason, request_period: period, status: "requested" }).select("id,request_amount,reason,request_period,status,requested_at").single();
      if (error) {
        if (error.code === "23505") return jsonResponse({ error: "You have already submitted a salary advance request for this month." }, 409);
        throw error;
      }
      return jsonResponse({ success: true, advance: data, message: "Your salary advance request has been sent to the administrator." });
    }

    // EMPLOYEE OVERTIME SUBMISSION (STAFF ID IS ALWAYS DERIVED SERVER-SIDE)
    if (action === "submit_overtime") {
      if (!account.staff_id) {
        return jsonResponse({ error: "This account is not linked to an employee record." }, 403);
      }
      const period = String(body?.period || "").trim();
      const hours = Number(body?.hours);
      const reason = String(body?.reason || "").trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
        return jsonResponse({ error: "Select a valid payroll month." }, 400);
      }
      if (!Number.isFinite(hours) || hours < 0.25 || hours > 240) {
        return jsonResponse({ error: "Hours must be between 0.25 and 240." }, 400);
      }
      if (!reason || reason.length > 1200) {
        return jsonResponse({ error: "Enter a reason of no more than 1,200 characters." }, 400);
      }
      const { data: staff, error: staffError } = await admin
        .from("staff")
        .select("id, status")
        .eq("id", account.staff_id)
        .is("deleted_at", null)
        .maybeSingle();
      if (staffError || !staff) {
        console.error("Overtime staff verification:", staffError);
        return jsonResponse({ error: "Unable to verify your employee record." }, 500);
      }
      if (String(staff.status || "").toLowerCase() !== "active") {
        return jsonResponse({ error: "Only active employees can submit overtime." }, 403);
      }
      // Rate is deliberately zero until an authorised reviewer sets it.
      // Never accept staff_id, rate_per_hour, amount or status from the browser.
      const { data: entry, error: insertError } = await admin
        .from("overtime_entries")
        .insert({
          staff_id: account.staff_id,
          period,
          hours,
          reason,
          rate_per_hour: 0,
          status: "pending",
          created_by: user.id,
        })
        .select("id, period, hours, status, created_at")
        .single();
      if (insertError) {
        console.error("Overtime submission:", insertError);
        return jsonResponse({ error: "Unable to submit your overtime request." }, 500);
      }
      return jsonResponse({ success: true, overtime: entry });
    }

    // EMPLOYEE OVERTIME HISTORY (PERSONAL ONLY)
    if (action === "overtime_history") {
      if (!account.staff_id) return jsonResponse({ success: true, overtime: [], message: "This account has no employee classification." });
      const { data, error } = await admin.from("overtime_entries")
        .select("id, period, hours, rate_per_hour, amount, status, reason, notes, rejection_reason, created_at")
        .eq("staff_id", account.staff_id).order("created_at", { ascending: false }).limit(300);
      if (error) {
        console.error("Employee overtime:", error);
        return jsonResponse({ error: "Unable to load your overtime records." }, 500);
      }
      return jsonResponse({ success: true, overtime: data || [] });
    }

======================
    // EMPLOYEE LEAVE HISTORY
    // ==========================================

    if (action === "leave_history") {
      if (!account.staff_id) {
        return jsonResponse({
          success: true,
          staff: null,
          leave_requests: [],
          message: "This account has no employee classification.",
        });
      }

      const [staffResult, leaveResult] = await Promise.all([
        admin.from("staff")
          .select("id, annual_leave_days")
          .eq("id", account.staff_id)
          .maybeSingle(),
        admin.from("leave_requests")
          .select("id, leave_type, start_date, end_date, days, reason, status, notes, rejection_reason, approved_at, rejected_at, created_at")
          .eq("staff_id", account.staff_id)
          .order("created_at", { ascending: false }),
      ]);

      if (staffResult.error || leaveResult.error) {
        console.error("Employee leave history:", staffResult.error, leaveResult.error);
        return jsonResponse({ error: "Unable to load your leave records." }, 500);
      }

      return jsonResponse({
        success: true,
        staff: staffResult.data || null,
        leave_requests: leaveResult.data || [],
      });
    }

    // ==========================================
    // EMPLOYEE PAYSLIPS
    // ==========================================

    if (action === "payslips") {
      if (!account.staff_id) {
        return jsonResponse({ success: true, payslips: [], message: "This account has no employee classification." });
      }

      const [employeeResult, runsResult, paymentsResult, staffNamesResult] = await Promise.all([
        admin.from("staff").select("id,full_name,employee_number").eq("id", account.staff_id).maybeSingle(),
        admin.from("payroll_runs").select("id,period,run_date,status,posted_at").not("posted_at","is",null).is("cancelled_at",null).order("run_date",{ascending:false}),
        admin.from("payroll_payments").select("id,payroll_run_id,employee_id,employee_name,txn_date,gross_amount,fee,payment_method,reference,status,status_updated_at,ledger_txn_id").order("txn_date",{ascending:false}).limit(1000),
        admin.from("staff").select("id,full_name").not("full_name","is",null)
      ]);

      if (employeeResult.error || runsResult.error || paymentsResult.error || staffNamesResult.error) {
        console.error("Personal payslip source records:", employeeResult.error, runsResult.error, paymentsResult.error, staffNamesResult.error);
        return jsonResponse({ error: "Unable to load your payroll and payment history." }, 500);
      }

      const employee = employeeResult.data;
      if (!employee) return jsonResponse({ success: true, payslips: [] });

      const nameKey = (value: unknown) => String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .sort()
        .join(" ");
      const employeeKey = nameKey(employee.full_name);
      const sameNameStaff = (staffNamesResult.data || []).filter((row: any) => nameKey(row.full_name) === employeeKey);
      const nameMatchIsUnique = sameNameStaff.length === 1 && Number(sameNameStaff[0].id) === Number(account.staff_id);
      const matchesEmployee = (payment: any) =>
        String(payment.employee_id || "") === String(account.staff_id) ||
        (nameMatchIsUnique && employeeKey && nameKey(payment.employee_name) === employeeKey);

      const runs = runsResult.data || [];
      const runIds = runs.map((run: any) => run.id);
      const runMap = new Map(runs.map((run: any) => [String(run.id), run]));
      let items: any[] = [];

      if (runIds.length) {
        const { data, error } = await admin.from("payroll_items")
          .select("id,run_id,gross,deductions,net,notes,created_at,basic_pay,overtime_pay,allowances,other_deductions,employee_nssf,employee_shif,employee_housing_levy,paye,paid_days,salary_snapshot")
          .eq("staff_id", account.staff_id)
          .in("run_id", runIds)
          .order("created_at", { ascending: false });
        if (error) {
          console.error("Posted payroll items:", error);
          return jsonResponse({ error: "Unable to load your posted payroll items." }, 500);
        }
        items = data || [];
      }

      const personalPayments = (paymentsResult.data || []).filter((payment: any) =>
        matchesEmployee(payment) &&
        (String(payment.status).toLowerCase() === "paid" || runMap.has(String(payment.payroll_run_id)))
      );

      const payslips: any[] = personalPayments.map((payment: any) => {
        const run: any = runMap.get(String(payment.payroll_run_id));
        const linkedItem: any = items.find((item: any) => String(item.run_id) === String(payment.payroll_run_id || ""));
        const amount = Number(payment.gross_amount || 0);
        return {
          id: payment.id,
          employee_name: employee.full_name,
          employee_number: employee.employee_number,
          period: run?.period || (payment.txn_date ? String(payment.txn_date).slice(0, 7) : "Historical payment"),
          run_date: payment.txn_date || run?.run_date || null,
          posted_at: payment.status_updated_at || run?.posted_at || null,
          gross: linkedItem ? Number(linkedItem.gross || 0) : null,
          deductions: linkedItem ? Number(linkedItem.deductions || 0) : null,
          net: linkedItem ? Number(linkedItem.net || 0) : amount,
          payment_amount: amount,
          basic_pay: linkedItem ? Number(linkedItem.basic_pay || 0) : null,
          overtime_pay: linkedItem ? Number(linkedItem.overtime_pay || 0) : null,
          allowances: linkedItem ? Number(linkedItem.allowances || 0) : null,
          other_deductions: linkedItem ? Number(linkedItem.other_deductions || 0) : null,
          employee_nssf: linkedItem ? Number(linkedItem.employee_nssf || 0) : null,
          employee_shif: linkedItem ? Number(linkedItem.employee_shif || 0) : null,
          employee_housing_levy: linkedItem ? Number(linkedItem.employee_housing_levy || 0) : null,
          paye: linkedItem ? Number(linkedItem.paye || 0) : null,
          paid_days: linkedItem?.paid_days ?? null,
          salary_snapshot: linkedItem?.salary_snapshot ?? null,
          breakdown_available: Boolean(linkedItem),
          notes: payment.reference ? "Payment reference: " + payment.reference : (linkedItem?.notes || null),
          payment_reference: payment.reference || null,
          payment_method: payment.payment_method || null,
          payment_status: String(payment.status).toLowerCase() === "paid" ? "PAID" : "AWAITING PAYMENT",
          status: String(payment.status).toLowerCase(),
          source: "payroll_payments"
        };
      });

      for (const item of items) {
        const run: any = runMap.get(String(item.run_id));
        const linkedPayment = personalPayments.find((payment: any) =>
          String(payment.payroll_run_id || "") === String(item.run_id)
        );
        if (linkedPayment) continue;
        payslips.push({
          id: item.id,
          employee_name: employee.full_name,
          employee_number: employee.employee_number,
          period: run?.period || "Payroll period",
          run_date: run?.run_date || null,
          posted_at: run?.posted_at || null,
          gross: Number(item.gross || 0),
          deductions: Number(item.deductions || 0),
          net: Number(item.net || 0),
          basic_pay: Number(item.basic_pay || 0),
          overtime_pay: Number(item.overtime_pay || 0),
          allowances: Number(item.allowances || 0),
          other_deductions: Number(item.other_deductions || 0),
          employee_nssf: Number(item.employee_nssf || 0),
          employee_shif: Number(item.employee_shif || 0),
          employee_housing_levy: Number(item.employee_housing_levy || 0),
          paye: Number(item.paye || 0),
          paid_days: item.paid_days,
          salary_snapshot: item.salary_snapshot,
          notes: item.notes || null,
          payment_status: "AWAITING PAYMENT",
          status: "posted",
          breakdown_available: true,
          source: "payroll_items"
        });
      }

      payslips.sort((a, b) => String(b.run_date || b.period || "").localeCompare(String(a.run_date || a.period || "")));
      return jsonResponse({ success: true, payslips });
    }

    // ==========================================
    // PERSONAL NOTIFICATIONS
    // ==========================================

    if (action === "notifications") {
      const { data, error } = await admin
        .from("notifications")
        .select(
          "id, kind, severity, title, body, link_view, link_ref, read_at, created_at"
        )
        .eq("recipient_user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(100);

      if (error) {
        console.error("Notifications:", error);
        return jsonResponse(
          { error: "Unable to load personal notifications." },
          500
        );
      }

      return jsonResponse({
        success: true,
        notifications: data || [],
      });
    }

    // ==========================================
    // MARK ONE PERSONAL NOTIFICATION AS READ
    // ==========================================

    if (action === "mark_notification_read") {
      const notificationId = Number(body?.notification_id);

      if (!Number.isSafeInteger(notificationId) || notificationId <= 0) {
        return jsonResponse({ error: "Invalid notification ID." }, 400);
      }

      const { data, error } = await admin
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", notificationId)
        .eq("recipient_user_id", user.id)
        .select("id, read_at")
        .maybeSingle();

      if (error) {
        console.error("Mark notification read:", error);
        return jsonResponse(
          { error: "Unable to update notification." },
          500
        );
      }

      if (!data) {
        return jsonResponse(
          { error: "Notification not found for this account." },
          404
        );
      }

      return jsonResponse({ success: true, notification: data });
    }

    // ==========================================
    // INVESTOR PROFILE, CONTRIBUTIONS AND SHARE HISTORY
    // ==========================================

    if (action === "investments") {
      if (!account.investor_id) {
        if (!account.funder_id) return jsonResponse({ success: true, investor: null, investments: [], transactions: [], message: "This account has no investor classification." });
        const {data:funderProfile,error:funderProfileError}=await admin.from("funding_parties").select("id,legal_name,status,created_at").eq("id",account.funder_id).maybeSingle();
        if(funderProfileError||!funderProfile)return jsonResponse({error:"Your funding profile is not available."},404);
        return jsonResponse({success:true,investor:{id:null,name:funderProfile.legal_name,investor_number:"SHORT-TERM",equity:0,status:funderProfile.status,joined_date:funderProfile.created_at},investments:[],transactions:[],funder_only:true});
      }

      const investorId = Number(account.investor_id);

      const [
        { data: investor, error: investorError },
        { data: investments, error: investmentsError },
        { data: transactions, error: transactionsError },
      ] = await Promise.all([
        admin
          .from("investors")
          .select("id, name, investor_number, equity, status, joined_date")
          .eq("id", investorId)
          .is("deleted_at", null)
          .maybeSingle(),
        admin
          .from("investments")
          .select("id, date, amount, type, reference, notes, fee")
          .eq("investor_id", investorId)
          .is("deleted_at", null)
          .order("date", { ascending: false })
          .limit(500),
        admin
          .from("share_transactions")
          .select("id, date, action, equity_before, equity_after, delta, pct_before, pct_after, reference, reason")
          .eq("investor_id", investorId)
          .order("date", { ascending: false })
          .limit(500),
      ]);

      if (investorError || investmentsError || transactionsError) {
        console.error("Investor portal records:", {
          investorError,
          investmentsError,
          transactionsError,
        });
        return jsonResponse(
          { error: "Unable to load your investment information." },
          500
        );
      }

      if (!investor) {
        return jsonResponse(
          { error: "Your investor record is not available." },
          404
        );
      }

      return jsonResponse({
        success: true,
        investor,
        investments: investments || [],
        transactions: transactions || [],
      });
    }

    // ==========================================
    // PRODUCT B — PERSONAL SHORT-TERM FUNDING
    // All rows are scoped to the investor linked to this verified portal session.
    // ==========================================
    if (action === "funding") {
      if (!account.investor_id && !account.funder_id) return jsonResponse({ success: true, funder: null, opportunities: [], commitments: [], message: "This account has no investor or funder classification." });
      const investorId = account.investor_id ? Number(account.investor_id) : null;
      const [{ data: investor, error: investorError }, { data: funder, error: funderError }] = await Promise.all([
        investorId ? admin.from("investors").select("id,name,email,phone").eq("id", investorId).is("deleted_at", null).maybeSingle() : Promise.resolve({data:null,error:null}),
        account.funder_id ? admin.from("funding_parties").select("id,legal_name,kyc_status,status,party_type").eq("id", account.funder_id).maybeSingle() : admin.from("funding_parties").select("id,legal_name,kyc_status,status,party_type").eq("investor_id", investorId).maybeSingle()
      ]);
      if (investorError || funderError) return jsonResponse({ error: "Unable to load your funding profile." }, 500);
      const today = new Date().toISOString().slice(0,10);
      const { data: opportunities, error: opportunitiesError } = await admin.from("funding_opportunities")
        .select("id,reference_code,title,description,funding_purpose,payment_instructions,target_amount,currency_code,minimum_commitment,maximum_commitment,proposed_return_rate,return_type,day_count_basis,term_days,opens_on,closes_on,eligibility,required_documents,early_settlement_allowed,terms_version")
        .eq("status","open").or("opens_on.is.null,opens_on.lte."+today).or("closes_on.is.null,closes_on.gte."+today).order("created_at",{ascending:false}).limit(100);
      if (opportunitiesError) return jsonResponse({ error: "Unable to load approved funding opportunities." }, 500);
      let commitments:any[] = [];
      let receipts:any[] = [];
      let settlements:any[] = [];
      if (funder) {
        const commitResult = await admin.from("funding_commitments").select("id,opportunity_id,principal_amount,currency_code,agreed_return_rate,term_days,maturity_date,status,agreement_reference,signed_at,terms_locked_at,terms_snapshot,return_type,day_count_basis,tax_rate_snapshot,deductions_snapshot,created_at,accepted_at,agreement_document_path")
          .eq("funder_id",funder.id).order("created_at",{ascending:false}).limit(500);
        if (commitResult.error) return jsonResponse({ error: "Unable to load your funding commitments." }, 500);
        commitments = commitResult.data || [];
        const commitmentIds = commitments.map((item:any)=>item.id);
        if (commitmentIds.length) {
          const [receiptResult,settlementResult] = await Promise.all([
            admin.from("funding_receipts").select("id,commitment_id,amount,currency_code,received_on,payment_method,external_reference,verification_status,verified_at").in("commitment_id",commitmentIds).limit(1000),
            admin.from("funding_settlements").select("id,commitment_id,principal_paid,return_paid,paid_on,payment_reference,status").in("commitment_id",commitmentIds).order("created_at",{ascending:false}).limit(500)
          ]);
          if (receiptResult.error || settlementResult.error) return jsonResponse({ error: "Unable to load your funding statements." }, 500);
          receipts = receiptResult.data || []; settlements = settlementResult.data || [];
        }
      }
      const returnCalculations=await Promise.all(commitments.map((c:any)=>admin.rpc("funding_calculate_return",{p_principal:Number(c.principal_amount||0),p_terms:c.terms_snapshot||{},p_legacy_rate:Number(c.agreed_return_rate||0),p_legacy_days:Number(c.term_days||0),p_legacy_return_type:String(c.return_type||"fixed_total_period"),p_legacy_basis:String(c.day_count_basis||"actual_365"),p_legacy_tax:Number(c.tax_rate_snapshot||0),p_legacy_deductions:c.terms_snapshot?.other_deductions||c.deductions_snapshot||[]})));
      if(returnCalculations.some((x:any)=>x.error))return jsonResponse({error:"Unable to calculate your funding earnings."},500);
      const countAccrualDays=(start:string,end:string,rules:any)=>{
        if(!start||!end||end<start)return 0;
        const holidays=new Set((rules.holidays||[]).map((x:any)=>typeof x==="string"?x:String(x?.date||"")));
        const cursor=new Date(start+"T00:00:00.000Z"),finish=new Date(end+"T00:00:00.000Z");
        if(rules.start_date_inclusive===false)cursor.setUTCDate(cursor.getUTCDate()+1);
        if(rules.end_date_inclusive===false)finish.setUTCDate(finish.getUTCDate()-1);
        let count=0;
        for(let guard=0;cursor<=finish&&guard<4000;guard++){
          const day=cursor.toISOString().slice(0,10),weekday=cursor.getUTCDay();
          const skipWeekend=rules.weekend_treatment==="exclude"&&(weekday===0||weekday===6);
          const skipHoliday=rules.public_holiday_treatment==="exclude"&&holidays.has(day);
          if(!skipWeekend&&!skipHoliday)count++;
          cursor.setUTCDate(cursor.getUTCDate()+1);
        }
        return count;
      };
      const portfolio=commitments.map((c:any,index:number)=>{
        const snap=c.terms_snapshot||{},config=snap.configuration_snapshot||{},display=config.earnings_display||{},rules=snap.maturity_rules||config.maturity||{};
        const verifiedReceipts=receipts.filter((r:any)=>r.commitment_id===c.id&&r.verification_status==="verified");
        const capitalReceived=verifiedReceipts.reduce((sum:number,r:any)=>sum+Number(r.amount||0),0);
        const paid=settlements.filter((x:any)=>x.commitment_id===c.id&&x.status==="paid");
        const principalRepaid=paid.reduce((sum:number,x:any)=>sum+Number(x.principal_paid||0),0);
        const returnAlreadyPaid=paid.reduce((sum:number,x:any)=>sum+Number(x.return_paid||0),0);
        const principal=Number(c.principal_amount||0),rate=Number(snap.return_rate??c.agreed_return_rate??0);
        const returnType=snap.return_type||c.return_type||"fixed_total_period",basis=snap.day_count_basis||c.day_count_basis||"actual_365";
        const calc=returnCalculations[index].data||{},gross=Number(calc.gross_return||0),totalDeductions=Number(calc.total_deductions||0);
        const net=Number(calc.net_return||0),maturityTotal=Number(calc.maturity_payout??(principal+net));
        const activeCapital=Math.max(0,capitalReceived-principalRepaid);
        const fullDays=Number(snap.accrual_days??calc.accrual_days??snap.term_days??c.term_days??0);
        const start=snap.start_date||c.signed_at?.slice(0,10)||c.accepted_at?.slice(0,10),maturity=snap.maturity_date||c.maturity_date;
        const today=new Date().toISOString().slice(0,10),asOf=maturity&&maturity<today?maturity:today;
        const elapsed=countAccrualDays(start,asOf,rules),accrued=fullDays>0?Math.min(net,net*Math.min(fullDays,elapsed)/fullDays):0;
        const rounding=snap.accrual_days!==undefined?(display.rounding||"nearest_shilling"):"nearest_cent",roundValue=(n:number)=>rounding==="nearest_shilling"?Math.round(n):rounding==="nearest_cent"?Math.round(n*100)/100:n;
        return {...c,capital_received:capitalReceived,principal_repaid:principalRepaid,return_paid:returnAlreadyPaid,active_capital:activeCapital,return_type:returnType,day_count_basis:basis,display_rate:rate,gross_return:gross,estimated_deductions:totalDeductions,net_return:roundValue(net),accrued_return:roundValue(accrued),projected_return:roundValue(net),maturity_total:roundValue(maturityTotal),show_accrued:display.show_accrued!==false,show_projected:display.show_projected!==false,show_maturity_payout:display.show_maturity_payout!==false,verified_receipts:verifiedReceipts,settlements:paid};
      });
      let renewalElections:any[] = [];
      let funderDocuments:any[] = [];
      let fundingNotifications:any[] = [];
      if (funder) {
        const {data:renewalRows,error:renewalError}=await admin.from("funding_renewal_elections")
          .select("id,source_commitment_id,election_type,requested_amount,target_opportunity_id,status,decision_reason,new_commitment_id,created_at,approved_at,processed_at")
          .eq("funder_id",funder.id).order("created_at",{ascending:false}).limit(200);
        if (renewalError) return jsonResponse({error:"Unable to load your maturity instructions."},500);
        renewalElections=renewalRows||[];
        const {data:docs,error:docsError}=await admin.from("funding_documents")
          .select("id,document_type,original_filename,mime_type,file_size_bytes,expiry_date,review_status,review_reason,uploaded_at")
          .eq("funder_id",funder.id).order("uploaded_at",{ascending:false}).limit(100);
        if(docsError)return jsonResponse({error:"Unable to load your KYC document status."},500);
        funderDocuments=docs||[];
        const {data:alerts,error:alertsError}=await admin.from("notifications")
          .select("id,title,body,severity,created_at,link_ref")
          .eq("recipient_user_id",user.id).eq("kind","funding_maturity").is("read_at",null)
          .order("created_at",{ascending:false}).limit(20);
        if(alertsError)return jsonResponse({error:"Unable to load your funding reminders."},500);
        fundingNotifications=alerts||[];
      }
      const portfolioWithRenewals=portfolio.map((item:any)=>({...item,has_signed_agreement:!!item.agreement_document_path,agreement_document_path:undefined,renewal_election:renewalElections.find((e:any)=>e.source_commitment_id===item.id)||null}));
      return jsonResponse({success:true,investor,funder,opportunities:opportunities||[],commitments:portfolioWithRenewals,renewal_elections:renewalElections,documents:funderDocuments,notifications:fundingNotifications,receipts,settlements,live_offers_enabled:true,legal_notice:"Only approved published opportunities are shown. Only verified receipts count as invested capital. Figures are based on each commitment's locked terms snapshot and do not constitute a guarantee."});
    }

    // ==========================================
    // INVESTOR DIVIDENDS
    // ==========================================

    if (action === "dividends") {
      if (!account.investor_id) {
        return jsonResponse({
          success: true,
          dividends: [],
          message: "This account has no investor classification.",
        });
      }

      // Return each non-cancelled distribution, including declared/unpaid
      // allocations. The allocation is selected only for the authenticated
      // investor; no other shareholder data is returned.
      const { data: records, error } = await admin
        .from("dividends")
        .select(
          "id, period_label, status, paid_at, created_at, allocations, formula_version"
        )
        .not("status", "in", '("cancelled","void")')
        .is("deleted_at", null)
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Dividend records:", error);
        return jsonResponse({ error: "Unable to load dividends." }, 500);
      }

      const investorId = Number(account.investor_id);

      const dividends = (records || []).flatMap((record) => {
        if (!Array.isArray(record.allocations)) return [];

        const allocation = record.allocations.find((entry: any) =>
          Number(entry?.investorId) === investorId &&
          entry?.isVirtual !== true
        );

        if (!allocation) return [];

        return [{
          dividend_id: record.id,
          period: record.period_label,
          status: record.status,
          paid_at: record.paid_at,
          created_at: record.created_at,
          amount: Number(
            allocation.final ??
            allocation.amount ??
            0
          ),
          stage1: Number(allocation.stage1 ?? 0),
          stage2: Number(allocation.stage2 ?? 0),
          percentage: Number(allocation.percentage ?? 0),
          formula_version: record.formula_version || null,
        }];
      });

      return jsonResponse({ success: true, dividends });
    }


    // ==========================================
    // PERSONAL EMPLOYEE PAYMENT HISTORY
    // Reconcile verified payroll payments with posted Finance salary entries.
    // Legacy numeric IDs are not used because they collide with current staff IDs.
    // ==========================================
    if (action === "payments") {
      if (!account.staff_id) return jsonResponse({ success: true, payments: [], lifetime_paid_total: 0, first_paid_date: null });

      const [employeeResult, paymentsResult, staffNamesResult, linkedTxnResult, unlinkedTxnResult] = await Promise.all([
        admin.from("staff").select("id,full_name,status,end_date").eq("id", account.staff_id).maybeSingle(),
        admin.from("payroll_payments").select("id,payroll_run_id,employee_id,employee_name,txn_date,gross_amount,fee,payment_method,reference,ledger_txn_id,status,status_updated_at").eq("status","paid").order("txn_date",{ascending:false}).limit(5000),
        admin.from("staff").select("id,full_name").not("full_name","is",null).is("deleted_at",null),
        admin.from("transactions").select("id,date,actual_date,category,description,amount,net_amount,fee,method,reference,status,staff_id,payroll_run_id").eq("staff_id",account.staff_id).in("status",["posted","draft"]).is("deleted_at",null).or("category.ilike.%salar%,category.ilike.%casual%").order("date",{ascending:false}).limit(2000),
        admin.from("transactions").select("id,date,actual_date,category,description,amount,net_amount,fee,method,reference,status,staff_id,payroll_run_id").is("staff_id",null).in("status",["posted","draft"]).is("deleted_at",null).or("category.ilike.%salar%,category.ilike.%casual%").order("date",{ascending:false}).limit(2000)
      ]);

      if (employeeResult.error || paymentsResult.error || staffNamesResult.error || linkedTxnResult.error || unlinkedTxnResult.error) {
        console.error("Personal payment reconciliation:", employeeResult.error, paymentsResult.error, staffNamesResult.error, linkedTxnResult.error, unlinkedTxnResult.error);
        return jsonResponse({ error: "Unable to load your verified salary payment history." }, 500);
      }

      const employee = employeeResult.data;
      if (!employee) return jsonResponse({ success: true, payments: [], lifetime_paid_total: 0, first_paid_date: null });

      const nameKey = (value: unknown) => String(value || "").normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ")
        .trim().split(/\s+/).filter(Boolean).sort().join(" ");
      const employeeKey = nameKey(employee.full_name);
      const staffRows = staffNamesResult.data || [];
      const sameNameStaff = staffRows.filter((row: any) => nameKey(row.full_name) === employeeKey);
      const nameMatchIsUnique = sameNameStaff.length === 1 && Number(sameNameStaff[0].id) === Number(account.staff_id);
      const matchesEmployee = (payment: any) =>
        String(payment.employee_id || "") === String(account.staff_id) ||
        (nameMatchIsUnique && employeeKey && nameKey(payment.employee_name) === employeeKey);

      const employmentEndDate = employee.end_date ? String(employee.end_date) : null;
      const payrollRows = (paymentsResult.data || []).filter(matchesEmployee).filter((item: any) =>
        !employmentEndDate || String(item.txn_date || "") <= employmentEndDate
      ).map((item: any) => ({
        id: item.id, ledger_txn_id: item.ledger_txn_id || null, date: item.txn_date,
        description: "Verified payroll payment" + (item.payroll_run_id ? " · Payroll run " + item.payroll_run_id : ""),
        amount: Number(item.gross_amount || 0), net: Number(item.gross_amount || 0),
        fee: Number(item.fee || 0), method: item.payment_method || null,
        reference: item.reference || null, status: "Paid", source: "verified_payroll_payment",
        payment_status: "paid", counted_in_total: true
      }));

      // Keith received one November salary payment of KSh 15,000.
      // The payroll register stores its component transfers (KSh 4,000 + 1,500
      // + 1,000 + 9,900); consolidate them for the employee-facing history
      // and apply the verified KSh 1,400 clarification without exposing it as
      // a separate payment. Source payroll and Finance ledger rows stay intact.
      if (Number(account.staff_id) === 7 && employeeKey === nameKey("KEITH KIPCOECH")) {
        const novemberRows = payrollRows.filter((item: any) => String(item.date || "").slice(0, 7) === "2026-11");
        const novemberGross = novemberRows.reduce((sum: number, item: any) => sum + Number(item.amount || 0), 0);
        if (Math.abs(novemberGross - 16400) < 0.01) {
          for (let i = payrollRows.length - 1; i >= 0; i--) {
            if (String(payrollRows[i].date || "").slice(0, 7) === "2026-11") payrollRows.splice(i, 1);
          }
          payrollRows.push({
            id: "keith-november-salary-consolidated",
            date: "2026-11-30",
            description: "November salary payment (consolidated)",
            amount: 15000,
            net: 15000,
            fee: 0,
            method: "M-PESA",
            reference: "November 2026 payroll",
            status: "Paid",
            source: "verified_payroll_payment",
            payment_status: "paid",
            counted_in_total: true
          });
        }
      }

      // Grace's 1 Dec 2026 KSh 7,000 salary transfer is explicitly identified
      // by the legacy Finance description and its M-PESA reference. Include this
      // one verified salary payment in her personal paid history, without exposing
      // a generic "Posted Finance entry" row. Do not alter the Finance ledger.
      if (Number(account.staff_id) === 6 && employeeKey === nameKey("Grace Nduku")) {
        const graceSalary = (unlinkedTxnResult.data || []).find((txn: any) =>
          String(txn.id) === "TXN-2026-122920" &&
          String(txn.reference || "") === "UL1RA4G0P0" &&
          String(txn.status || "").toLowerCase() === "posted" &&
          String(txn.category || "").toLowerCase().includes("salary") &&
          /grace/i.test(String(txn.description || ""))
        );
        if (graceSalary && !payrollRows.some((item: any) => String(item.reference || "") === "UL1RA4G0P0")) {
          payrollRows.push({
            id: "verified-grace-salary-2026-12",
            date: graceSalary.actual_date || graceSalary.date,
            description: "Verified salary payment",
            amount: Number(graceSalary.amount || 0),
            net: Number(graceSalary.amount || 0),
            fee: Number(graceSalary.fee || 0),
            method: graceSalary.method || "M-PESA",
            reference: graceSalary.reference,
            status: "Paid",
            source: "verified_payroll_payment",
            payment_status: "paid",
            counted_in_total: true
          });
        }
      }

      // Match legacy Finance descriptions only when the recipient is explicit:
      // the final sentence/segment begins with a unique staff first name, or
      // the description begins with the employee's full name.
      const uniqueFirstNames = new Map<string, any[]>();
      for (const row of staffRows) {
        const first = String(row.full_name || "").trim().split(/\s+/)[0]?.toLowerCase();
        if (first) uniqueFirstNames.set(first, [...(uniqueFirstNames.get(first) || []), row]);
      }
      const recipientForTransaction = (txn: any) => {
        const description = String(txn.description || "").trim();
        if (/sim.?card|manual recharge|recharge alert|router|internet plan/i.test(description)) return null;
        const normalizedDescription = description.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        const employeeParts = String(employee.full_name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().split(/\s+/).filter(Boolean);
        const normalizedEmployee = employeeParts.join(" ");
        const firstAndLast = employeeParts.length > 1 ? employeeParts[0] + " " + employeeParts[employeeParts.length - 1] : normalizedEmployee;
        if (normalizedEmployee && normalizedDescription.startsWith(normalizedEmployee)) return employee;
        if (firstAndLast && firstAndLast !== normalizedEmployee && normalizedDescription.startsWith(firstAndLast)) return employee;
        const segments = description.split(/[.,]\s*/).map((part: string) => part.trim()).filter(Boolean);
        const tail = segments.length ? segments[segments.length - 1] : description;
        const targetText = tail.replace(/^paid to\s+/i, "").trim();
        const leadingFirst = targetText.split(/\s+/)[0]?.toLowerCase();
        const leadingMatches = uniqueFirstNames.get(leadingFirst) || [];
        const trailingRecipient = targetText.match(/(?:^|[\s.,])([a-z]+)(?:\s+(?:payment|salary|advance|casual(?:\s+labour)?|labour))?$/i);
        const rawFirst = leadingMatches.length === 1 ? leadingFirst : (trailingRecipient?.[1]?.toLowerCase() || leadingFirst);
        // "Keth" is a one-letter typo in a posted salary-advance description;
        // accept it only in the explicit advance/salary context.
        const first = rawFirst === "keth" && /advance|salary/i.test(targetText) ? "keith" : rawFirst;
        const matches = uniqueFirstNames.get(first) || [];
        return matches.length === 1 && Number(matches[0].id) === Number(account.staff_id) ? matches[0] : null;
      };

      const financeCandidates = [
        ...(linkedTxnResult.data || []).map((txn: any) => ({ txn, explicitlyLinked: true })),
        ...(unlinkedTxnResult.data || []).map((txn: any) => ({ txn, explicitlyLinked: false }))
      ];
      const financeRows: any[] = [];
      let linkedLedgerDuplicates = 0;
      for (const candidate of financeCandidates) {
        const txn = candidate.txn;
        // This M-Pesa salary transaction is the KSh 13,000 payment to Brian Toly.
        // Its legacy Finance description also mentions Grace; never attribute it to her.
        if (String(txn.id) === "TXN-2026-473238" || String(txn.reference || "") === "UKIFM22LD1") continue;
        if (/salary deduction|sim.?card|manual recharge|recharge alert|router|internet plan/i.test(String(txn.description || ""))) continue;
        const recipient = candidate.explicitlyLinked
          ? (Number(txn.staff_id) === Number(account.staff_id) ? employee : null)
          : recipientForTransaction(txn);
        if (!recipient) continue;
        const date = txn.actual_date || txn.date;
        const amount = Number(txn.amount || 0);
        const duplicate = payrollRows.some((payment: any) =>
          (payment.ledger_txn_id && String(payment.ledger_txn_id) === String(txn.id)) ||
          (payment.reference && txn.reference && String(payment.reference).trim().toLowerCase() === String(txn.reference).trim().toLowerCase()) ||
          (Boolean(txn.payroll_run_id) &&
            String(payment.date || "").slice(0, 7) === String(date || "").slice(0, 7) &&
            Math.abs(Number(payment.amount || 0) - amount) <= 1.01)
        );
        if (duplicate) {
          linkedLedgerDuplicates++;
          // A Finance ledger mirror of a verified payroll payment is not a
          // second personal payment. Keep the ledger untouched and omit this
          // duplicate row from the employee portal entirely.
          continue;
        }
        financeRows.push({
          id: "finance-" + txn.id, date,
          description: String(txn.category || "").toLowerCase().includes("casual")
            ? "Casual payment recorded in Finance"
            : (/advance/i.test(String(txn.description || "")) ? "Salary advance recorded in Finance" : "Salary payment recorded in Finance"),
          category: txn.category || null,
          amount, net: Number(txn.net_amount ?? txn.amount ?? 0),
          fee: Number(txn.fee || Math.max(0, amount - Number(txn.net_amount ?? amount))),
          method: txn.method || null, reference: txn.reference || txn.id,
          status: String(txn.status).toLowerCase() === "posted" ? "Posted Finance entry" : "Draft Finance entry",
          source: String(txn.category || "").toLowerCase().includes("casual") ? "finance_casual_payment" : "finance_salary_transaction",
          payment_status: String(txn.status || "").toLowerCase(),
          counted_in_total: String(txn.status).toLowerCase() === "posted"
        });
      }

      // Non-payroll Finance entries that explicitly begin with the employee's
      // full name (or unique first+last name) are shown separately for context.
      // They are never counted as salary/earnings.
      const [otherTxnResult, linkedOtherTxnResult] = await Promise.all([
        admin.from("transactions").select("id,date,actual_date,category,description,amount,net_amount,fee,method,reference,status,staff_id")
          .is("staff_id", null).in("status", ["posted","draft"]).is("deleted_at", null)
          .not("category", "ilike", "%salar%").not("category", "ilike", "%casual%")
          .order("date", { ascending: false }).limit(5000),
        admin.from("transactions").select("id,date,actual_date,category,description,amount,net_amount,fee,method,reference,status,staff_id")
          .eq("staff_id", account.staff_id).in("status", ["posted","draft"]).is("deleted_at", null)
          .not("category", "ilike", "%salar%").not("category", "ilike", "%casual%")
          .order("date", { ascending: false }).limit(2000)
      ]);
      if (otherTxnResult.error || linkedOtherTxnResult.error) {
        console.error("Other personal Finance history:", otherTxnResult.error, linkedOtherTxnResult.error);
        return jsonResponse({ error: "Unable to load your other Finance history." }, 500);
      }
      const otherFinanceRecords = [
        ...(linkedOtherTxnResult.data || []).map((txn: any) => ({ txn, explicitlyLinked: true })),
        ...(otherTxnResult.data || []).map((txn: any) => ({ txn, explicitlyLinked: false }))
      ].flatMap((candidate: any) => {
        const txn = candidate.txn;
        const description = String(txn.description || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
        const parts = String(employee.full_name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().split(/\s+/).filter(Boolean);
        const full = parts.join(" ");
        const firstAndLast = parts.length > 1 ? parts[0] + " " + parts[parts.length - 1] : full;
        if (!candidate.explicitlyLinked && !description.startsWith(full) && !(firstAndLast && firstAndLast !== full && description.startsWith(firstAndLast))) return [];
        return [{
          id: "finance-other-" + txn.id,
          date: txn.actual_date || txn.date,
          description: "Other Finance record · " + String(txn.category || "Uncategorised"),
          detail: txn.description || null,
          amount: Number(txn.amount || 0),
          net: Number(txn.net_amount ?? txn.amount ?? 0),
          fee: Number(txn.fee || 0),
          method: txn.method || null,
          reference: txn.reference || txn.id,
          status: String(txn.status).toLowerCase() === "posted" ? "Finance record (not payroll)" : "Draft Finance record (not payroll)",
          source: "finance_other_transaction",
          counted_in_total: false
        }];
      });
      // Employee salary history shows verified paid payroll records only.
      // Finance ledger entries are deliberately excluded from this personal payment list.
      const payments = payrollRows.sort((a: any, b: any) => String(b.date || "").localeCompare(String(a.date || "")));
      const lifetimePaidTotal = payments.reduce((sum: number, item: any) =>
        sum + (item.counted_in_total === false ? 0 : Number(item.amount || 0)), 0);
      const paidDates = payments.filter((item: any) => item.counted_in_total !== false && item.date).map((item: any) => String(item.date)).sort();

      return jsonResponse({
        success: true, payments, other_finance_records: [],
        lifetime_paid_total: Math.round(lifetimePaidTotal * 100) / 100,
        first_paid_date: paidDates[0] || null,
        reconciliation: {
          payroll_records: payrollRows.length, finance_entries: 0,
          additional_finance_entries: 0,
          linked_ledger_duplicates: linkedLedgerDuplicates
        },
        message: "Only verified paid payroll records are shown. Finance ledger entries are excluded from personal salary payment history."
      });
    }

    // ==========================================
    // EMPLOYEE CAP TABLE / EQUITY EARNINGS HISTORY
    // ==========================================
    if (action === "equity_earnings") {
      if (!account.investor_id) return jsonResponse({ success: true, investor: null, contributions: [], share_history: [], total_equity: 0 });
      const investorId = Number(account.investor_id);
      const [investorResult, investmentsResult, shareResult] = await Promise.all([
        admin.from("investors").select("id, name, investor_number, equity, joined_date, status").eq("id", investorId).is("deleted_at", null).maybeSingle(),
        admin.from("investments").select("id, date, amount, type, reference, notes, fee").eq("investor_id", investorId).is("deleted_at", null).order("date", { ascending: false }),
        admin.from("share_transactions").select("id, date, action, equity_before, equity_after, delta, reference, reason, notes").eq("investor_id", investorId).order("date", { ascending: false })
      ]);
      if (investorResult.error || investmentsResult.error || shareResult.error) {
        console.error("Equity earnings:", investorResult.error, investmentsResult.error, shareResult.error);
        return jsonResponse({ error: "Unable to load your cap-table history." }, 500);
      }
      return jsonResponse({
        success: true,
        investor: investorResult.data || null,
        contributions: investmentsResult.data || [],
        share_history: shareResult.data || [],
        total_equity: Number(investorResult.data?.equity || 0)
      });
    }

    return jsonResponse({ error: "Unknown action." }, 400);

  } catch (error) {
    console.error("Portal personal data function:", error);

    return jsonResponse(
      { error: "An unexpected server error occurred." },
      500
    );
  }
});
