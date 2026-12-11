import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";

const URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed." }, 405);
  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return reply({ error: "Authentication required." }, 401);
    const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
    // Verify ES256 access tokens against the project's current JWKS.
    // auth.getUser(token) can reject otherwise valid sessions after signing-key
    // rotation; getClaims verifies the signature and issuer locally.
    const { data: verified, error: claimsError } = await admin.auth.getClaims(token);
    const subject = verified?.claims?.sub;
    if (claimsError || typeof subject !== "string" || !subject) {
      console.error("Task workflow JWT verification failed", claimsError);
      return reply({ error: "Your session could not be verified. Sign out and sign in again." }, 401);
    }
    const user = {
      id: subject,
      email: typeof verified.claims.email === "string" ? verified.claims.email : null,
    };
    const userClient = createClient(URL, ANON, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Invalid request." }, 400);
    const action = String(body.action || "");

    const managementPermission = async (kind: "view" | "edit") => {
      const { data, error } = await userClient.rpc(kind === "view" ? "portal_management_can_view" : "portal_management_can_edit", { p_module: "Tasks" });
      return !error && data === true;
    };
    const employeeAccount = async () => {
      const { data, error } = await admin.from("personal_portal_accounts").select("staff_id,account_status").eq("user_id", user.id).maybeSingle();
      if (error || !data || data.account_status !== "active" || !data.staff_id) return null;
      const { data: staff } = await admin.from("staff").select("id,full_name,phone,status,deleted_at").eq("id", data.staff_id).maybeSingle();
      if (!staff || staff.status !== "active" || staff.deleted_at) return null;
      return staff;
    };

    const htmlEscape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch] || ch));
    // Interpret scheduled work dates using the live calendar date in Kenya.
    // Date-only database values are kept as calendar dates (not shifted by UTC offsets).
    const formatWorkDate = (value: unknown) => {
      if (value === null || value === undefined || String(value).trim() === "") return "Not scheduled";
      const raw = String(value).trim();
      const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
      let targetParts: { year: number; month: number; day: number };
      if (dateOnly) {
        targetParts = { year: Number(dateOnly[1]), month: Number(dateOnly[2]), day: Number(dateOnly[3]) };
        const check = new Date(Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day, 12));
        if (check.getUTCFullYear() !== targetParts.year || check.getUTCMonth() + 1 !== targetParts.month || check.getUTCDate() !== targetParts.day) return "Not scheduled";
      } else {
        const parsed = new Date(raw);
        if (Number.isNaN(parsed.getTime())) return "Not scheduled";
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
        }).formatToParts(parsed);
        targetParts = {
          year: Number(parts.find((part) => part.type === "year")?.value),
          month: Number(parts.find((part) => part.type === "month")?.value),
          day: Number(parts.find((part) => part.type === "day")?.value),
        };
      }
      const nowParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
      }).formatToParts(new Date());
      const today = {
        year: Number(nowParts.find((part) => part.type === "year")?.value),
        month: Number(nowParts.find((part) => part.type === "month")?.value),
        day: Number(nowParts.find((part) => part.type === "day")?.value),
      };
      const dayDifference = Math.round((
        Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day) -
        Date.UTC(today.year, today.month - 1, today.day)
      ) / 86400000);
      const calendarDate = new Date(Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day, 12));
      const fullDate = new Intl.DateTimeFormat("en-KE", {
        weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
      }).format(calendarDate);
      const dateOnlyLabel = new Intl.DateTimeFormat("en-KE", {
        day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
      }).format(calendarDate);
      if (dayDifference === 0) return `Today (${dateOnlyLabel})`;
      if (dayDifference === 1) return `Tomorrow (${dateOnlyLabel})`;
      return fullDate;
    };
    // Render the exact calendar date chosen in the ticket date picker.
    // This deliberately does not compare against today's date or infer a date.
    const formatSelectedScheduleDate = (value: unknown) => {
      if (value === null || value === undefined || String(value).trim() === "") return "Pending scheduling confirmation";
      const raw = String(value).trim();
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
      if (match) {
        const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
        const calendarDate = new Date(Date.UTC(year, month - 1, day, 12));
        if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() + 1 !== month || calendarDate.getUTCDate() !== day) {
          return "Pending scheduling confirmation";
        }
        return new Intl.DateTimeFormat("en-KE", {
          weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
        }).format(calendarDate);
      }
      return "Pending scheduling confirmation";
    };
    const formatDeadline = (value: unknown) => {
      if (!value) return "Not specified";
      const raw = String(value);
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return formatWorkDate(raw);
      const date = new Date(raw);
      if (Number.isNaN(date.getTime())) return raw;
      return new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Africa/Nairobi" }).format(date);
    };
    const queueTicketAssignmentUpdate = async (ticket: any, message: string, metadata: Record<string, unknown> = {}) => {
      if (!ticket?.customer_phone && !ticket?.customer_email) return { queued: 0 };
      const selected = Array.isArray(ticket.customer_notification_channels) && ticket.customer_notification_channels.length
        ? ticket.customer_notification_channels : ["whatsapp"];
      const channels = [...new Set(selected.map((value: unknown) => String(value).toLowerCase()))]
        .filter((value: string) => ["whatsapp", "sms", "email"].includes(value));
      const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#1f2937;line-height:1.55">
        <div style="background:#10243a;color:#fff;padding:18px 22px;border-radius:10px 10px 0 0">
          <div style="font-size:12px;letter-spacing:1.5px;color:#8ddbd2;font-weight:bold">STARLINK ULTRANET</div>
          <h2 style="margin:6px 0 0;font-size:20px">STARLINK SERVICE REQUEST SCHEDULED</h2>
        </div>
        <div style="padding:20px 22px;border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px">
          <p>Dear ${htmlEscape(ticket.customer_name || "Customer")},</p><p>Thank you for choosing STARLINK ULTRANET. Your service request has been registered and our technical team is coordinating the appointment.</p>
          <table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px">
            ${Object.entries(metadata).filter(([key]) => ["ticket_reference","service","location","scheduled_date","scheduled_time","assigned_team"].includes(key)).map(([key,value]) =>
              `<tr><td style="padding:9px 8px;border-bottom:1px solid #edf0f3;color:#64748b;width:38%;font-weight:600">${htmlEscape(({ticket_reference:"Ticket",service:"Service",location:"Location",scheduled_date:"Scheduled Date",scheduled_time:"Scheduled Time",assigned_team:"Assigned Team"} as Record<string,string>)[key] || key)}</td><td style="padding:9px 8px;border-bottom:1px solid #edf0f3">${htmlEscape(value)}</td></tr>`
            ).join("")}
          </table>
          <p style="margin:18px 0 0">The STARLINK ULTRANET Technical Team will attend to your service request at the location indicated above. ${htmlEscape(metadata.scheduled_date || "").includes("Pending scheduling confirmation") ? "We will confirm the appointment date and time once scheduling is finalized." : "Please refer to the confirmed appointment details above."}</p>
          <p style="font-size:12px;color:#64748b;margin-top:18px">STARLINK Customer Support</p>
        </div>
      </div>`;
      let queued = 0;
      for (const channel of channels) {
        const contact = channel === "email" ? ticket.customer_email : ticket.customer_phone;
        if (!contact) {
          console.warn(`Ticket ${ticket.id}: ${channel} selected but customer contact is missing.`);
          continue;
        }
        const dedupeKey = `ticket:${ticket.id}:technician_assigned:${channel}:${String(ticket.customer_email || ticket.customer_phone)}`;
        const { error } = await admin.from("notification_queue").upsert({
          event_type: "ticket_technician_assigned", channel, recipient_contact: contact,
          dedupe_key: dedupeKey,
          payload: {
            message, subject: `STARLINK Ticket ${ticket.ticket_reference || ticket.id} — Technician Assigned`,
            html, task_id: ticket.id, ticket_reference: ticket.ticket_reference, ...metadata
          },
          status: "pending", scheduled_for: new Date().toISOString()
        }, { onConflict: "dedupe_key", ignoreDuplicates: true });
        if (error) console.error("Consolidated ticket assignment notification queue failed", { channel, error });
        else queued++;
      }
      const { error: historyError } = await admin.from("ticket_communication_history").insert({
        task_id: ticket.id, event_type: "technician_assigned", message,
        recipient_contact: ticket.customer_email || ticket.customer_phone,
        channel: channels.join(","), actor_user_id: user.id, metadata
      });
      if (historyError) console.error("Ticket assignment communication history insert failed", historyError);
      return { queued };
    };

    const queueCustomerUpdate = async (task: any, eventType: string, message: string, metadata: Record<string, unknown> = {}) => {
      if (!task?.customer_phone) return;
      const channels = Array.isArray(task.customer_notification_channels) && task.customer_notification_channels.length
        ? task.customer_notification_channels : ["whatsapp"];
      for (const channel of channels) {
        if (!["whatsapp", "sms"].includes(channel)) continue;
        const dedupeKey = `ticket:${task.id}:${eventType}:${channel}:${task.customer_phone}:${String(metadata.staff_id || metadata.lifecycle || "")}`;
        const { error } = await admin.from("notification_queue").upsert({
          event_type: eventType, channel, recipient_contact: task.customer_phone, dedupe_key: dedupeKey,
          payload: { message, task_id: task.id, ticket_reference: task.ticket_reference, ...metadata },
          status: "pending", scheduled_for: new Date().toISOString()
        }, { onConflict: "dedupe_key", ignoreDuplicates: true });
        if (error) console.error("Customer ticket notification queue failed", error);
      }
      const { error: historyError } = await admin.from("ticket_communication_history").insert({
        task_id: task.id, event_type: eventType, message,
        recipient_contact: task.customer_phone, channel: channels.join(","),
        actor_user_id: user.id, metadata
      });
      if (historyError) console.error("Ticket communication history insert failed", historyError);
    };

    if (action === "create_ticket") {
      if (!(await managementPermission("edit"))) return reply({ error: "Tasks edit permission required." }, 403);
      const customerName = String(body.customer_name || "").trim();
      const customerPhone = String(body.customer_phone || "").trim();
      const complaint = String(body.complaint || body.customer_complaint || "").trim();
      const issueCategory = String(body.issue_category || "").trim();
      const title = String(body.title || complaint.slice(0, 100) || "Customer service ticket").trim();
      if (!customerName || !customerPhone || !complaint || !issueCategory) return reply({ error: "Customer name, primary phone, reported issue and issue category are required." }, 400);
      const { data: configuredCategory, error: categoryError } = await admin.from("active_task_categories").select("code,name").eq("code", issueCategory).maybeSingle();
      if (categoryError) throw categoryError;
      if (!configuredCategory) return reply({ error: "Choose an issue category configured by an administrator." }, 400);
      if (customerName.length > 160 || customerPhone.length > 40 || complaint.length > 6000) return reply({ error: "Ticket details exceed the allowed length." }, 400);
      const channels = [...new Set((Array.isArray(body.customer_notification_channels) ? body.customer_notification_channels : ["whatsapp"]).map((v: unknown) => String(v).toLowerCase()))];
      if (!channels.length || channels.some((v: string) => !["whatsapp","sms","email"].includes(v))) return reply({ error: "Choose WhatsApp, SMS, Gmail, or a combination." }, 400);
      const customerEmail = String(body.customer_email || "").trim();
      if (channels.includes("email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return reply({ error: "A valid customer email is required when Gmail notifications are selected." }, 400);
      const scheduledWorkDate = body.scheduled_work_date === null || body.scheduled_work_date === undefined || String(body.scheduled_work_date).trim() === ""
        ? null : String(body.scheduled_work_date).trim();
      if (scheduledWorkDate && !/^\d{4}-\d{2}-\d{2}$/.test(scheduledWorkDate)) {
        return reply({ error: "Scheduled work date must be the exact date selected in the date picker." }, 400);
      }
      const id = crypto.randomUUID();
      const reference = "TKT-" + new Date().toISOString().slice(0,10).replaceAll("-","") + "-" + crypto.randomUUID().slice(0,6).toUpperCase();
      const { data: ticket, error } = await admin.from("tasks").insert({
        id, title, description: complaint, instructions: complaint, priority: String(body.priority || "normal"),
        status: "draft", progress_pct: 0, created_by: user.email || user.id, source: "customer_ticket",
        task_type: "service", category_code: issueCategory, customer_reference: String(body.customer_account_id || "").trim() || null,
        ticket_reference: reference, customer_name: customerName, customer_phone: customerPhone,
        customer_alternative_phone: String(body.customer_alternative_phone || "").trim() || null,
        customer_account_id: String(body.customer_account_id || "").trim() || null,
        customer_location: String(body.customer_location || "").trim() || null,
        customer_complaint: complaint, customer_notification_channels: channels,
        scheduled_work_date: scheduledWorkDate,
        ticket_opened_at: new Date().toISOString(), customer_confirmation_required: false
      }).select("*").single();
      if (error) throw error;
      // Customer receives one consolidated update after technician assignment, not a
      // preliminary confirmation plus a second assignment message.
      return reply({ success: true, task_id: id, ticket_reference: reference, ticket });
    }

    const staffId = Number(body.staff_id);
    const taskId = String(body.task_id || "").trim();

    if (action === "assign_task") {
      if (!(await managementPermission("edit"))) return reply({ error: "Tasks edit permission required." }, 403);
      if (!taskId || !Array.isArray(body.staff_ids) || body.staff_ids.length > 50) return reply({ error: "A valid task and employee list are required." }, 400);
      const mode = String(body.assignment_mode || "single");
      if (!["single","everyone_must_complete","first_to_claim","open_pool"].includes(mode)) return reply({ error: "Invalid assignment mode." }, 400);
      const rawIds = body.staff_ids;
      const ids = [...new Set(rawIds.map((v: unknown) => Number(v)))];
      if ((mode === "single" && ids.length > 1) || (mode === "everyone_must_complete" && ids.length < 2) ||
          (mode === "first_to_claim" || mode === "open_pool") && ids.length !== 0 ||
          ids.some((v: number) => !Number.isSafeInteger(v) || v <= 0)) return reply({ error: "Invalid employee selection." }, 400);
      const { data: task, error: taskErr } = await admin.from("tasks").select("id,status").eq("id", taskId).is("deleted_at", null).maybeSingle();
      if (taskErr || !task) return reply({ error: "Task not found." }, 404);
      const { data: staff, error: staffErr } = ids.length
        ? await admin.from("staff").select("id").in("id", ids).eq("status", "active").is("deleted_at", null)
        : { data: [], error: null };
      if (staffErr || (staff || []).length !== ids.length) return reply({ error: "Every selected employee must be active." }, 400);
      const rows = ids.map((id: number) => ({ task_id: taskId, staff_id: id, assignment_state: "assigned" }));
      const { data: existingAssignments, error: existingErr } = await admin.from("task_assignments").select("id,staff_id").eq("task_id", taskId);
      if (existingErr) throw existingErr;
      const selected = new Set(ids);
      const removedIds = (existingAssignments || []).filter((row: any) => !selected.has(Number(row.staff_id))).map((row: any) => row.id);
      if (removedIds.length) {
        const { error } = await admin.from("task_assignments").delete().in("id", removedIds);
        if (error) throw error;
      }
      const existingIds = new Set((existingAssignments || []).filter((row: any) => selected.has(Number(row.staff_id))).map((row: any) => Number(row.staff_id)));
      const newRows = rows.filter((row: any) => !existingIds.has(Number(row.staff_id)));
      if (newRows.length) {
        const { error } = await admin.from("task_assignments").insert(newRows);
        if (error) throw error;
      }
      const primary = ids.length ? ids[0] : null;
      const { error: updateErr } = await admin.from("tasks").update({
        assignment_mode: mode, assignee_staff_id: primary, status: ids.length ? "assigned" : "draft", updated_at: new Date().toISOString(),
        updated_by: user.email || user.id,
      }).eq("id", taskId).is("deleted_at", null);
      if (updateErr) throw updateErr;
      const { data: taskDetails, error: detailErr } = await admin.from("tasks")
        .select("id,title,description,instructions,expected_result,safety_instructions,materials_required,notes,category_code,subcategory,priority,status,service_status,start_date,deadline,scheduled_work_date,scheduled_at,notification_channel,notification_channels,ticket_reference,customer_name,customer_phone,customer_email,customer_location,customer_package,customer_complaint,customer_id,location_id,site_landmark,project_id")
        .eq("id", taskId).maybeSingle();
      if (detailErr) throw detailErr;
      const requestedChannels = Array.isArray(body.notification_channels) ? body.notification_channels : [body.notification_channel || taskDetails?.notification_channel || "whatsapp"];
      const channels = [...new Set(requestedChannels.map((v: unknown) => String(v).toLowerCase()))];
      if (!channels.length || channels.some((v: string) => !["whatsapp","sms","email"].includes(v))) return reply({ error: "Select at least one valid notification channel." }, 400);
      const primaryChannel = channels[0];
      const { error: channelSaveErr } = await admin.from("tasks").update({ notification_channel: primaryChannel, notification_channels: channels }).eq("id", taskId);
      if (channelSaveErr) throw channelSaveErr;
      const isCustomerTicket = Boolean(taskDetails?.ticket_reference);
      if (isCustomerTicket && ids.length && newRows.length) {
        const { data: ticketRow, error: ticketRowError } = await admin.from("tasks")
          .select("id,ticket_reference,customer_name,customer_phone,customer_email,customer_location,customer_package,customer_notification_channels,customer_complaint,category_code,subcategory,service_status,status,scheduled_work_date,scheduled_at,customer_id,project_id")
          .eq("id", taskId).maybeSingle();
        if (ticketRowError) throw ticketRowError;
        let customerEmail = ticketRow?.customer_email || null;
        if (!customerEmail && ticketRow?.customer_id) {
          const { data: customer } = await admin.from("customers").select("email").eq("id", ticketRow.customer_id).maybeSingle();
          customerEmail = customer?.email || null;
        }
        if (!customerEmail && ticketRow?.customer_phone) {
          const { data: customer } = await admin.from("customers").select("email").eq("phone", ticketRow.customer_phone).maybeSingle();
          customerEmail = customer?.email || null;
        }
        let packageName = ticketRow?.customer_package || ticketRow?.subcategory || null;
        if (!packageName && ticketRow?.project_id) {
          const { data: project } = await admin.from("projects").select("name").eq("id", ticketRow.project_id).maybeSingle();
          packageName = project?.name || null;
        }
        const { data: assignedStaff, error: assignedStaffError } = await admin.from("staff")
          .select("id,full_name,phone,email").in("id", ids).eq("status", "active").is("deleted_at", null);
        if (assignedStaffError) throw assignedStaffError;
        const technicianNames = (assignedStaff || []).map((person: any) => String(person.full_name || "Technician")).join(", ") || "Not available";
        let issueCategory = ticketRow?.category_code || ticketRow?.subcategory || taskDetails.category_code || taskDetails.title || "Service issue";
        if (ticketRow?.category_code) {
          const { data: configuredIssueCategory } = await admin.from("active_task_categories")
            .select("name").eq("code", ticketRow.category_code).maybeSingle();
          if (configuredIssueCategory?.name) issueCategory = configuredIssueCategory.name;
        }
        const location = ticketRow?.customer_location || "Not provided";
        const service = issueCategory || ticketRow?.customer_complaint || "Service request";
        const scheduledValue = ticketRow?.scheduled_work_date || taskDetails.scheduled_work_date;
        const scheduledDate = formatSelectedScheduleDate(scheduledValue);
        const scheduledAt = ticketRow?.scheduled_at || taskDetails.scheduled_at || null;
        const scheduledTime = scheduledAt
          ? new Intl.DateTimeFormat("en-KE", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Africa/Nairobi" }).format(new Date(scheduledAt))
          : null;
        const assignedTeam = "STARLINK ULTRANET Technical Team";
        const customerMessage = [
          "STARLINK SERVICE REQUEST SCHEDULED", "",
          `Dear ${ticketRow?.customer_name || "Customer"},`, "",
          "Thank you for choosing STARLINK ULTRANET. Your service request has been registered and our technical team is coordinating the appointment.", "",
          `Ticket: ${ticketRow?.ticket_reference || taskId}`,
          `Service: ${service}`,
          `Location: ${location}`,
          `Scheduled Date: ${scheduledDate}`,
          ...(scheduledTime ? [`Scheduled Time: ${scheduledTime} (EAT)`] : []),
          `Assigned Team: ${assignedTeam}`, "",
          `The ${assignedTeam} will attend to your service request at the location indicated above. ${scheduledValue ? "Please refer to the confirmed appointment details above." : "We will confirm the appointment date and time once scheduling is finalized."}`
        ].join("\n");
        await queueTicketAssignmentUpdate({ ...ticketRow, customer_email: customerEmail }, customerMessage, {
          ticket_reference: ticketRow?.ticket_reference || taskId,
          service, location, scheduled_date: scheduledDate,
          ...(scheduledTime ? { scheduled_time: `${scheduledTime} (EAT)` } : {}),
          assigned_team: assignedTeam
        });
      }

      // Notify every active technician on a customer ticket, not just newly-added rows.
      // Ordinary tasks retain new-assignee-only notifications.
      // Reuse isCustomerTicket declared above for the customer notification block.
      const notificationTargetIds = isCustomerTicket ? ids : newRows.map((row: any) => Number(row.staff_id));
      if (notificationTargetIds.length && taskDetails) {
        const { data: recipients, error: recipientErr } = await admin.from("staff")
          .select("id,full_name,email,phone").in("id", notificationTargetIds)
          .eq("status", "active").is("deleted_at", null);
        if (recipientErr) throw recipientErr;
        const teamNames = (recipients || []).map((person: any) => String(person.full_name || "Assigned technician"));
        const teamList = teamNames.join(", ");
        const teamFingerprint = [...notificationTargetIds].sort((a: number, b: number) => a - b).join("-");
        const { data: portalAccounts, error: accountErr } = await admin.from("personal_portal_accounts")
          .select("staff_id,user_id").in("staff_id", notificationTargetIds).eq("account_status", "active");
        if (accountErr) throw accountErr;
        const userByStaff = new Map((portalAccounts || []).map((a: any) => [Number(a.staff_id), a.user_id]));
        const deadline = taskDetails.deadline ? new Date(`${taskDetails.deadline}T23:59:00+03:00`) : null;
        // Resolve linked client/location details once so every assigned technician
        // receives the same complete assignment brief.
        let clientName = taskDetails.customer_name || null;
        let clientContact = taskDetails.customer_phone || null;
        let locationName = taskDetails.customer_location || taskDetails.site_landmark || null;
        if (taskDetails.customer_id && (!clientName || !clientContact)) {
          const { data: customer, error: customerError } = await admin.from("customers")
            .select("name,phone,address,location_id").eq("id", taskDetails.customer_id).maybeSingle();
          if (customerError) console.warn("Task notification customer lookup failed", customerError);
          if (customer) {
            clientName = clientName || customer.name;
            clientContact = clientContact || customer.phone;
            locationName = locationName || customer.address;
            if (!taskDetails.location_id && customer.location_id) taskDetails.location_id = customer.location_id;
          }
        }
        if (!locationName && taskDetails.location_id) {
          const { data: location, error: locationError } = await admin.from("locations")
            .select("name").eq("id", taskDetails.location_id).maybeSingle();
          if (locationError) console.warn("Task notification location lookup failed", locationError);
          locationName = location?.name || null;
        }
        const taskReference = taskDetails.ticket_reference || taskDetails.id;
        const issueDescription = taskDetails.customer_complaint || taskDetails.description || taskDetails.title || "Not provided";
        const instructionLines = [
          taskDetails.instructions ? `Instructions: ${taskDetails.instructions}` : null,
          taskDetails.expected_result ? `Expected Result: ${taskDetails.expected_result}` : null,
          taskDetails.safety_instructions ? `Safety: ${taskDetails.safety_instructions}` : null,
          taskDetails.materials_required ? `Materials Required: ${taskDetails.materials_required}` : null,
        ].filter(Boolean);
        const instructionText = instructionLines.length ? instructionLines.join("\n") : "No additional instructions provided.";
        for (const person of recipients || []) {
          const colleagues = teamNames.filter((name: string) => name !== String(person.full_name || ""));
          const message = [
            "STARLINK TASK ASSIGNED", "",
            `Ticket/Task: ${taskReference}`,
            `Client: ${clientName || "Not specified"}`,
            `Contact: ${clientContact || "Not specified"}`,
            `Location: ${locationName || "Not specified"}`,
            `Task/Issue: ${issueDescription}`,
            `Scheduled Date: ${isCustomerTicket ? formatSelectedScheduleDate(taskDetails.scheduled_work_date) : formatWorkDate(taskDetails.scheduled_work_date)}`,
            `Deadline: ${formatDeadline(taskDetails.deadline)}`,
            `Priority: ${String(taskDetails.priority || "Normal").toUpperCase()}`,
            `Assigned To: ${person.full_name || "Technician"}`,
            `Other Technicians: ${colleagues.length ? colleagues.join(", ") : "None"}`, "",
            "TASK INSTRUCTIONS",
            instructionText, "",
            "Please coordinate with your team, attend to the assignment and update progress through My Tasks.",
            "Portal (for progress updates): https://reinchemo.github.io/investors/portal/tasks.html"
          ].join("\n");
          const portalUserId = userByStaff.get(Number(person.id));
          if (portalUserId) {
            const { error: portalErr } = await admin.from("notifications").insert({
              recipient_user_id: portalUserId, kind: "task_assigned",
              severity: taskDetails.priority === "urgent" ? "warning" : "info",
              title: isCustomerTicket ? `Ticket assigned: ${taskDetails.ticket_reference}` : "New task assigned",
              body: message,
              link_view: "tasks", link_ref: taskId,
              dedupe_key: isCustomerTicket ? `ticket-team-assigned:${taskId}:${person.id}:${teamFingerprint}` : `task-assigned:${taskId}:${person.id}`,
              metadata: { task_id: taskId, staff_id: person.id, channels, assigned_technicians: teamNames }
            });
            if (portalErr && !String(portalErr.message || "").includes("duplicate")) console.error("Portal task alert failed", portalErr);
          }
          for (const channel of channels) {
            const contact = channel === "email" ? person.email : person.phone;
            if (contact) {
              const dedupeKey = isCustomerTicket
                ? `ticket-team-assigned:${taskId}:${person.id}:${channel}:${teamFingerprint}`
                : `task-assigned:${taskId}:${person.id}:${channel}`;
              const { error: queueErr } = await admin.from("notification_queue").upsert({
                event_type: isCustomerTicket ? "ticket_technician_assigned" : "task_assigned",
                channel, recipient_contact: contact, dedupe_key: dedupeKey,
                payload: { message, subject: isCustomerTicket ? `Ticket ${taskDetails.ticket_reference} assigned to you` : `New STARLINK task: ${taskDetails.title}`,
                  html: `<div style="font-family:Arial,sans-serif;line-height:1.55"><p>Hello ${htmlEscape(person.full_name || "there")},</p><p>${htmlEscape(message).replaceAll("\n", "<br>")}</p><p><a href="https://reinchemo.github.io/investors/portal/tasks.html">Open My Tasks to update progress</a></p></div>`,
                  task_id: taskId, staff_id: person.id, name: person.full_name, assigned_technicians: teamNames },
                status: "pending", scheduled_for: new Date().toISOString()
              }, { onConflict: "dedupe_key", ignoreDuplicates: true });
              if (queueErr) console.error("Task assignment message queue failed", queueErr);
            } else console.warn(`No ${channel} contact for assigned staff ${person.id}; other selected channels and portal notification remain available.`);
            if (deadline) for (const days of [5,2,1]) {
              const scheduled = new Date(deadline.getTime() - days * 86400000);
              if (scheduled <= new Date()) continue;
              const { error: reminderErr } = await admin.from("task_notification_reminders").upsert({
                task_id: taskId, staff_id: person.id, channel, reminder_days: days, scheduled_for: scheduled.toISOString(), status: "scheduled"
              }, { onConflict: "task_id,staff_id,channel,reminder_days" });
              if (reminderErr) console.error("Task reminder schedule failed", reminderErr);
            }
          }
        }
      }
      const { error: commentErr } = await admin.from("task_comments").insert({
        task_id: taskId, author: user.email || "Management",
        body: mode === "first_to_claim" || mode === "open_pool" ? `Task published to ${mode.replaceAll("_"," ")} pool.` : `Task assigned to ${ids.length} employee(s) using ${mode} mode. Notifications: ${channels.join(', ')}.`,
        kind: "assignment_change",
      });
      if (commentErr) console.error("Task assignment history warning", commentErr);
      return reply({ success: true, task_id: taskId, assignment_mode: mode, assigned_staff_ids: ids, notification_channel: primaryChannel, notification_channels: channels });
    }

    if (action === "list_task_assignees") {
      if (!(await managementPermission("view"))) return reply({ error: "Tasks view permission required." }, 403);
      const taskIds = Array.isArray(body.task_ids) ? [...new Set(body.task_ids.map((v: unknown) => String(v).trim()).filter((v: string) => v.length > 0))].slice(0, 500) : [];
      if (!taskIds.length) return reply({ success: true, assignments: [] });
      const { data: rows, error: rowsErr } = await admin.from("task_assignments").select("task_id,staff_id").in("task_id", taskIds);
      if (rowsErr) throw rowsErr;
      const staffIds = [...new Set((rows || []).map((row: any) => Number(row.staff_id)).filter((id: number) => Number.isSafeInteger(id)))];
      const { data: staffRows, error: staffErr } = staffIds.length
        ? await admin.from("staff").select("id,full_name").in("id", staffIds)
        : { data: [], error: null };
      if (staffErr) throw staffErr;
      const names = new Map((staffRows || []).map((person: any) => [Number(person.id), person.full_name]));
      return reply({ success: true, assignments: (rows || []).map((row: any) => ({
        task_id: row.task_id, staff_id: Number(row.staff_id),
        staff_name: names.get(Number(row.staff_id)) || "Unknown staff",
      })) });
    }

    if (action === "list_task_assignments") {
      if (!(await managementPermission("view"))) return reply({ error: "Tasks view permission required." }, 403);
      if (!taskId) return reply({ error: "Task reference required." }, 400);
      const { data, error } = await admin.from("task_assignments").select("staff_id").eq("task_id", taskId);
      if (error) throw error;
      return reply({ success: true, staff_ids: (data || []).map((row: any) => Number(row.staff_id)) });
    }

    if (action === "claim_task") {
      const employee = await employeeAccount();
      if (!employee) return reply({ error: "An active employee-linked account is required." }, 403);
      if (!taskId) return reply({ error: "Task reference required." }, 400);
      const { data: task, error } = await admin.from("tasks").select("id,title,status,assignment_mode,assignee_staff_id").eq("id", taskId).is("deleted_at", null).maybeSingle();
      if (error || !task) return reply({ error: "Task not found." }, 404);
      if (!["first_to_claim","open_pool"].includes(task.assignment_mode)) return reply({ error: "This task is not available for claiming." }, 409);
      if (!["assigned","accepted"].includes(task.status)) return reply({ error: "This task is no longer available." }, 409);
      const { data: existing } = await admin.from("task_assignments").select("id,assignment_state").eq("task_id", taskId).eq("staff_id", employee.id).maybeSingle();
      if (existing && !["declined"].includes(existing.assignment_state)) return reply({ error: "You already have an assignment for this task." }, 409);
      const { data: claimed, error: claimErr } = await admin.from("task_assignments").upsert({
        task_id: taskId, staff_id: employee.id, assignment_state: "claimed", claimed_at: new Date().toISOString(),
      }, { onConflict: "task_id,staff_id" }).select("id").single();
      if (claimErr) {
        if (task.assignment_mode === "first_to_claim") return reply({ error: "Another employee may have claimed this task first. Refresh the task list." }, 409);
        throw claimErr;
      }
      if (task.assignment_mode === "first_to_claim") {
        const { data: updated } = await admin.from("tasks").update({
          assignee_staff_id: employee.id, status: "accepted", updated_at: new Date().toISOString(),
        }).eq("id", taskId).is("deleted_at", null).is("assignee_staff_id", null).select("id").maybeSingle();
        if (!updated) {
          await admin.from("task_assignments").delete().eq("id", claimed.id);
          return reply({ error: "Another employee claimed this task first." }, 409);
        }
      }
      await admin.from("task_comments").insert({ task_id: taskId, author: employee.full_name, body: "Task claimed by employee.", kind: "assignment_claim" });
      return reply({ success: true, task_id: taskId, assignment_id: claimed.id });
    }

    if (action === "list_my_assignments") {
      const employee = await employeeAccount();
      if (!employee) return reply({ error: "An active employee-linked account is required." }, 403);
      const { data, error } = await admin.from("task_assignments").select("id,task_id,assignment_state,progress_pct,assigned_at,claimed_at,completed_at,tasks(id,title,description,priority,status,deadline,assignment_mode,service_status)").eq("staff_id", employee.id).order("assigned_at", { ascending: false }).limit(300);
      if (error) throw error;
      const { data: pool, error: poolErr } = await admin.from("tasks").select("id,title,description,priority,status,deadline,assignment_mode,service_status").in("assignment_mode", ["first_to_claim","open_pool"]).is("assignee_staff_id", null).is("deleted_at", null).limit(100);
      if (poolErr) throw poolErr;
      return reply({ success: true, assignments: data || [], claimable_tasks: pool || [] });
    }

    if (action === "update_assignment") {
      const employee = await employeeAccount();
      if (!employee) return reply({ error: "An active employee-linked account is required." }, 403);
      if (!taskId) return reply({ error: "Task reference required." }, 400);
      const { data: assignment, error } = await admin.from("task_assignments").select("id,assignment_state,progress_pct").eq("task_id", taskId).eq("staff_id", employee.id).maybeSingle();
      if (error || !assignment) return reply({ error: "Assignment not found." }, 404);
      const allowed = ["accepted","in_progress","awaiting_review","rejected","completed","declined"];
      const next = String(body.assignment_state || assignment.assignment_state);
      if (!allowed.includes(next)) return reply({ error: "Invalid assignment status." }, 400);
      const progress = body.progress_pct === undefined ? assignment.progress_pct : Number(body.progress_pct);
      if (!Number.isInteger(progress) || progress < 0 || progress > 100) return reply({ error: "Progress must be 0-100." }, 400);
      const transitions: Record<string,string[]> = {
        claimed:["accepted","declined"], assigned:["accepted","declined"],
        accepted:["in_progress","declined"], in_progress:["awaiting_review"],
        rejected:["in_progress"], awaiting_review:[], approved:[], completed:[], declined:[],
      };
      if (next !== assignment.assignment_state && !(transitions[assignment.assignment_state] || []).includes(next)) return reply({ error: "This assignment transition is not allowed." }, 409);
      if (next === "awaiting_review" && progress !== 100) return reply({ error: "Complete 100% before requesting review." }, 400);
      if (next !== "awaiting_review" && progress === 100 && next !== "completed") return reply({ error: "Submit completed work for review." }, 400);
      const { data: updated, error: updateErr } = await admin.from("task_assignments").update({
        assignment_state: next, progress_pct: progress, updated_at: new Date().toISOString(),
        completed_at: next === "completed" ? new Date().toISOString() : null,
      }).eq("id", assignment.id).eq("assignment_state", assignment.assignment_state).select("*").maybeSingle();
      if (updateErr) throw updateErr;
      if (!updated) return reply({ error: "Assignment changed concurrently. Refresh and retry." }, 409);
      await admin.from("task_comments").insert({
        task_id: taskId, author: employee.full_name,
        body: `Assignment status changed to ${next}; progress ${progress}%.`,
        kind: "assignment_update",
      });
      const customerStateMessages: Record<string,string> = {
        accepted: "Your assigned technician has accepted the job.",
        in_progress: "Your work is now being worked on by the assigned technician.",
        awaiting_review: "The technician has completed the work and submitted it for review.",
        completed: "Your service ticket has been marked as completed."
      };
      if (customerStateMessages[next]) {
        const { data: customerTicket } = await admin.from("tasks")
          .select("id,ticket_reference,customer_name,customer_phone,customer_location,customer_notification_channels")
          .eq("id", taskId).maybeSingle();
        if (customerTicket?.customer_phone) {
          const firstName = String(employee.full_name || "Technician").trim().split(/\\s+/)[0];
          const message = `STARLINK ticket ${customerTicket.ticket_reference || taskId}: ${customerStateMessages[next]} Technician: ${firstName}. Official contact: ${employee.phone || "Contact STARLINK support"}.`;
          await queueCustomerUpdate(customerTicket, "ticket_${next}", message, {
            technician_first_name: firstName, technician_contact: employee.phone || null,
            assignment_state: next, progress_pct: progress
          });
        }
      }
      const { data: parent } = await admin.from("tasks").select("assignment_mode,status").eq("id", taskId).is("deleted_at", null).maybeSingle();
      if (parent) {
        if (parent.assignment_mode === "single" || parent.assignment_mode === "first_to_claim") {
          const parentStatus = next === "awaiting_review" ? "awaiting_review" : next === "in_progress" ? "in_progress" : next === "accepted" ? "accepted" : null;
          if (parentStatus) await admin.from("tasks").update({ status: parentStatus, progress_pct: progress, updated_at: new Date().toISOString(), updated_by: user.email || user.id }).eq("id", taskId).is("deleted_at", null);
        } else if (parent.assignment_mode === "everyone_must_complete") {
          const { data: allRows } = await admin.from("task_assignments").select("assignment_state").eq("task_id", taskId);
          const states = (allRows || []).map((row: any) => row.assignment_state);
          const allSubmitted = states.length > 0 && states.every((state: string) => ["awaiting_review","approved","completed"].includes(state));
          const anyRejected = states.some((state: string) => state === "rejected");
          const anyWorking = states.some((state: string) => ["claimed","accepted","in_progress","assigned"].includes(state));
          const aggregate = allSubmitted ? "awaiting_review" : anyRejected ? "rejected" : anyWorking ? "in_progress" : null;
          if (aggregate) await admin.from("tasks").update({ status: aggregate, updated_at: new Date().toISOString(), updated_by: user.email || user.id }).eq("id", taskId).is("deleted_at", null);
        }
      }
      return reply({ success: true, assignment: updated });
    }

    if (action === "set_service_status") {
      if (!(await managementPermission("edit"))) return reply({ error: "Tasks edit permission required." }, 403);
      const allowed = ["not_started","on_the_way","arrived","blocked","waiting_for_materials","working","finished"];
      const status = String(body.service_status || "");
      if (!taskId || !allowed.includes(status)) return reply({ error: "Valid task and service status required." }, 400);
      const { data, error } = await admin.from("tasks").update({ service_status: status, updated_at: new Date().toISOString(), updated_by: user.email || user.id }).eq("id", taskId).is("deleted_at", null).select("id,service_status").maybeSingle();
      if (error) throw error;
      if (!data) return reply({ error: "Task not found." }, 404);
      await admin.from("task_comments").insert({ task_id: taskId, author: user.email || "Management", body: `Service status changed to ${status}.`, kind: "service_status" });
      const { data: customerTicket } = await admin.from("tasks")
        .select("id,ticket_reference,customer_name,customer_phone,customer_location,customer_notification_channels,assignee_staff_id")
        .eq("id", taskId).maybeSingle();
      if (customerTicket?.customer_phone) {
        const { data: technician } = customerTicket.assignee_staff_id
          ? await admin.from("staff").select("full_name,phone").eq("id", customerTicket.assignee_staff_id).maybeSingle()
          : { data: null };
        const firstName = technician?.full_name ? String(technician.full_name).trim().split(/\\s+/)[0] : "Your service team";
        const labels: Record<string,string> = {
          not_started: "Your service request is awaiting work.",
          on_the_way: "Your technician has been dispatched and is on the way.",
          arrived: "Your technician has arrived at your location.",
          blocked: "Work is temporarily blocked. Our team will update you.",
          waiting_for_materials: "Work is waiting for required materials.",
          working: "Your work is currently being worked on.",
          finished: "The technician has marked the work as finished."
        };
        const message = `STARLINK ticket ${customerTicket.ticket_reference || taskId}: ${labels[status]} Assigned: ${firstName}. Official contact: ${technician?.phone || "Contact STARLINK support"}.`;
        await queueCustomerUpdate(customerTicket, `service_${status}`, message, {
          service_status: status, technician_first_name: technician?.full_name ? firstName : null,
          technician_contact: technician?.phone || null
        });
      }
      return reply({ success: true, task: data });
    }


    if (action === "ticket_lifecycle") {
      if (!(await managementPermission("edit"))) return reply({ error: "Tasks edit permission required." }, 403);
      if (!taskId) return reply({ error: "Ticket reference required." }, 400);
      const lifecycle = String(body.lifecycle || "");
      if (!["escalated", "resolved", "closed"].includes(lifecycle)) return reply({ error: "Invalid ticket lifecycle action." }, 400);
      const { data: ticket, error: ticketError } = await admin.from("tasks")
        .select("id,ticket_reference,customer_name,customer_phone,customer_location,customer_notification_channels,ticket_resolved_at,ticket_closed_at")
        .eq("id", taskId).is("deleted_at", null).maybeSingle();
      if (ticketError || !ticket || !ticket.ticket_reference) return reply({ error: "Customer ticket not found." }, 404);
      if (lifecycle === "closed" && !ticket.ticket_resolved_at) return reply({ error: "Resolve the ticket before closing it." }, 409);
      if (lifecycle === "resolved" && ticket.ticket_closed_at) return reply({ error: "A closed ticket cannot be resolved again." }, 409);
      const now = new Date().toISOString();
      const patch: Record<string, unknown> = { updated_at: now, updated_by: user.email || user.id };
      if (lifecycle === "escalated") patch.ticket_escalated_at = now;
      if (lifecycle === "resolved") { patch.ticket_resolved_at = now; patch.service_status = "finished"; }
      if (lifecycle === "closed") patch.ticket_closed_at = now;
      const { data: updated, error: updateError } = await admin.from("tasks").update(patch)
        .eq("id", taskId).is("deleted_at", null).select("id,ticket_reference,ticket_resolved_at,ticket_closed_at,ticket_escalated_at,service_status").single();
      if (updateError) throw updateError;
      const labels: Record<string,string> = {
        escalated: "Your ticket has been escalated to STARLINK management for priority attention.",
        resolved: "Our team has marked your service issue as resolved. Please contact STARLINK if the issue persists.",
        closed: "Your STARLINK service ticket has been closed. Thank you for choosing us."
      };
      const message = `STARLINK ticket ${ticket.ticket_reference}: ${labels[lifecycle]}`;
      await queueCustomerUpdate(ticket, `ticket_${lifecycle}`, message, { lifecycle, ticket_reference: ticket.ticket_reference });
      await admin.from("task_comments").insert({
        task_id: taskId, author: user.email || "Management",
        body: `Customer ticket ${lifecycle}.`, kind: `ticket_${lifecycle}`
      });
      return reply({ success: true, ticket: updated });
    }

    if (action === "record_ticket_feedback") {
      if (!(await managementPermission("edit"))) return reply({ error: "Tasks edit permission required." }, 403);
      if (!taskId) return reply({ error: "Ticket reference required." }, 400);
      const rating = Number(body.rating);
      const comments = String(body.comments || "").trim();
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return reply({ error: "Customer rating must be from 1 to 5." }, 400);
      if (comments.length > 3000) return reply({ error: "Feedback comments are too long." }, 400);
      const { data: ticket, error: ticketError } = await admin.from("tasks")
        .select("id,ticket_reference,customer_name,ticket_closed_at")
        .eq("id", taskId).is("deleted_at", null).maybeSingle();
      if (ticketError || !ticket || !ticket.ticket_reference) return reply({ error: "Customer ticket not found." }, 404);
      const { data: feedback, error } = await admin.from("ticket_feedback").upsert({
        task_id: taskId, customer_name: ticket.customer_name,
        rating, comments: comments || null, submitted_at: new Date().toISOString()
      }, { onConflict: "task_id" }).select("*").single();
      if (error) throw error;
      await admin.from("ticket_communication_history").insert({
        task_id: taskId, event_type: "feedback_recorded",
        message: `Customer feedback recorded: ${rating}/5.${comments ? " " + comments : ""}`,
        actor_user_id: user.id, metadata: { rating }
      });
      return reply({ success: true, feedback });
    }

    if (action === "get_ticket_history") {
      if (!(await managementPermission("view"))) return reply({ error: "Tasks view permission required." }, 403);
      if (!taskId) return reply({ error: "Ticket reference required." }, 400);
      const { data: ticket, error: ticketError } = await admin.from("tasks")
        .select("id,ticket_reference").eq("id", taskId).is("deleted_at", null).maybeSingle();
      if (ticketError || !ticket || !ticket.ticket_reference) return reply({ error: "Customer ticket not found." }, 404);
      const [{ data: history, error: historyError }, { data: feedback, error: feedbackError }, { data: queued, error: queueError }] = await Promise.all([
        admin.from("ticket_communication_history").select("id,event_type,message,recipient_contact,channel,metadata,created_at").eq("task_id", taskId).order("created_at", { ascending: false }).limit(100),
        admin.from("ticket_feedback").select("rating,comments,submitted_at").eq("task_id", taskId).maybeSingle(),
        admin.from("notification_queue").select("id,event_type,channel,recipient_contact,status,attempts,payload,scheduled_for,created_at").contains("payload", { task_id: taskId }).order("created_at", { ascending: false }).limit(100)
      ]);
      if (historyError) throw historyError;
      if (feedbackError) throw feedbackError;
      if (queueError) throw queueError;
      const delivery = (queued || []).map((item: any) => ({
        id: item.id, event_type: item.event_type, channel: item.channel, recipient_contact: item.recipient_contact,
        status: item.status, attempts: item.attempts,
        message: item.payload?.message || "", scheduled_for: item.scheduled_for, created_at: item.created_at
      }));
      return reply({ success: true, history: history || [], delivery, feedback: feedback || null });
    }

    return reply({ error: "Unsupported action." }, 400);
  } catch (error) {
    console.error("Task assignment workflow error", error);
    return reply({ error: "Unable to process task assignment request." }, 500);
  }
});