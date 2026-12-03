
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";

function getServiceRoleKey(): string {
  const directKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (directKey) return directKey;

  const rawKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!rawKeys) return "";

  try {
    const parsed = JSON.parse(rawKeys);

    if (Array.isArray(parsed)) {
      const match = parsed.find((item) => {
        const value = typeof item === "string" ? item : item?.key;
        return typeof value === "string" &&
          (value.startsWith("sb_secret_") || value.startsWith("eyJ"));
      });

      return typeof match === "string" ? match : match?.key ?? "";
    }

    if (parsed && typeof parsed === "object") {
      for (const [name, value] of Object.entries(parsed)) {
        if (
          typeof value === "string" &&
          (name.toLowerCase().includes("service") ||
            value.startsWith("sb_secret_"))
        ) {
          return value;
        }
      }

      for (const value of Object.values(parsed)) {
        if (typeof value === "string" && value.startsWith("eyJ")) {
          return value;
        }
      }
    }
  } catch {
    if (rawKeys.startsWith("sb_secret_") || rawKeys.startsWith("eyJ")) {
      return rawKeys;
    }
  }

  return "";
}

const SERVICE_ROLE_KEY = getServiceRoleKey();

const allowedOrigins = Array.from(new Set([
  ...(Deno.env.get("ALLOWED_ORIGINS") ?? "http://localhost:5500,http://127.0.0.1:5500")
    .split(",").map((origin) => origin.trim()).filter(Boolean),
  "https://reinchemo.github.io",
  "https://investors-lake.vercel.app",
]));

const supabaseAdmin = createClient(
  SUPABASE_URL,
  SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  },
);

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };

  if (origin && allowedOrigins.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

function jsonResponse(
  status: number,
  data: Record<string, unknown>,
  origin: string | null,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json",
    },
  });
}

function getBearerToken(request: Request): string | null {
  const authorization = request.headers.get("Authorization");

  if (!authorization) return null;

  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? null;
}

function validId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
  );
}

async function writeAuditLog(input: {
  actor: string;
  action: string;
  entityId: string;
  before: unknown;
  after: unknown;
  ipAddress: string | null;
  deviceInfo: string | null;
}): Promise<void> {
  const { error } = await supabaseAdmin
    .from("audit_log")
    .insert({
      actor: input.actor,
      action: input.action,
      module: "Personal Portal Accounts",
      entity_id: input.entityId,
      record_before: input.before,
      record_after: input.after,
      changed_fields: ["account_status", "staff_id", "investor_id", "funder_id"],
      reason: "Personal portal account administration",
      ip_address: input.ipAddress,
      device_info: input.deviceInfo,
    });

  if (error) {
    console.error("Audit log insert failed:", error.message);
    throw new Error("Account change could not be fully audited.");
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("Origin");

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(origin),
    });
  }

  if (request.method !== "POST") {
    return jsonResponse(
      405,
      { error: "Method not allowed." },
      origin,
    );
  }

  if (origin && !allowedOrigins.includes(origin)) {
    return jsonResponse(
      403,
      { error: "Origin not allowed." },
      origin,
    );
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    console.error("Missing Supabase server configuration.");
    return jsonResponse(
      500,
      { error: "Server configuration is incomplete." },
      origin,
    );
  }

  try {
    const token = getBearerToken(request);

    if (!token) {
      return jsonResponse(
        401,
        { error: "Authentication is required." },
        origin,
      );
    }

    // Verify the actual caller using Supabase Auth.
    const { data: claimsData, error: claimsError } = await supabaseAdmin.auth.getClaims(token);
    const callerId = claimsData?.claims?.sub;
    if (claimsError || typeof callerId !== "string") {
      console.error("Portal account token verification failed:", claimsError?.message);
      return jsonResponse(401, { error: "Your login session could not be verified. Please sign in again." }, origin);
    }
    const user = { id: callerId };

    // Only a Full Administrator may manage portal accounts.
    const { data: roleRows, error: roleError } = await supabaseAdmin
      .from("user_roles")
      .select("roles!inner(is_full_admin)")
      .eq("user_id", user.id);

    if (roleError) {
      console.error("Administrator verification failed:", roleError.message);
      return jsonResponse(
        500,
        { error: "Unable to verify administrator permissions." },
        origin,
      );
    }

    const isFullAdmin = (roleRows ?? []).some((row: any) => {
      const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
      return role?.is_full_admin === true;
    });

    if (!isFullAdmin) {
      return jsonResponse(
        403,
        { error: "Full Administrator permission is required." },
        origin,
      );
    }

    let body: Record<string, unknown>;

    try {
      body = await request.json();
    } catch {
      return jsonResponse(
        400,
        { error: "Request body must be valid JSON." },
        origin,
      );
    }

    const action = body.action;

    // =====================================================
    // ACTION 1: LIST USERS AND AVAILABLE RECORDS
    // =====================================================

    if (action === "list_users") {
      const requestedPage = Number(body.page ?? 1);
      const requestedPerPage = Number(body.per_page ?? 100);

      if (
        !Number.isInteger(requestedPage) || requestedPage < 1 ||
        !Number.isInteger(requestedPerPage) ||
        requestedPerPage < 1 || requestedPerPage > 100
      ) {
        return jsonResponse(
          400,
          {
            error:
              "page must be positive and per_page must be between 1 and 100.",
          },
          origin,
        );
      }

      const { data: authData, error: authListError } =
        await supabaseAdmin.auth.admin.listUsers({
          page: requestedPage,
          perPage: requestedPerPage,
        });

      if (authListError) {
        console.error("User list retrieval failed:", authListError.message);
        return jsonResponse(
          500,
          { error: "Unable to retrieve existing user accounts." },
          origin,
        );
      }

      const authUsers = authData.users ?? [];
      const userIds = authUsers.map((item) => item.id);

      let profiles: any[] = [];
      let portalAccounts: any[] = [];

      if (userIds.length > 0) {
        const [
          { data: profileRows, error: profileError },
          { data: accountRows, error: accountError },
        ] = await Promise.all([
          supabaseAdmin
            .from("profiles")
            .select("id, full_name, email, phone, starlink_id, username")
            .in("id", userIds),

          supabaseAdmin
            .from("personal_portal_accounts")
            .select(
              "id, user_id, staff_id, investor_id, funder_id, account_status",
            )
            .in("user_id", userIds),
        ]);

        if (profileError || accountError) {
          console.error(
            "Portal account list details failed:",
            profileError?.message ?? accountError?.message,
          );

          return jsonResponse(
            500,
            { error: "Unable to retrieve portal account details." },
            origin,
          );
        }

        profiles = profileRows ?? [];
        portalAccounts = accountRows ?? [];
      }

      const profileById = new Map(
        profiles.map((item) => [item.id, item]),
      );

      const accountByUserId = new Map(
        portalAccounts.map((item) => [item.user_id, item]),
      );

      const searchTerm = typeof body.search === "string"
        ? body.search.trim().toLowerCase().slice(0, 100)
        : "";

      const users = authUsers.map((authUser) => {
        const profile = profileById.get(authUser.id) ?? null;
        const account = accountByUserId.get(authUser.id) ?? null;

        return {
          id: authUser.id,
          email: profile?.username ?? authUser.email ?? profile?.email ?? null,
          username: profile?.username ?? null,
          created_at: authUser.created_at,
          last_sign_in_at: authUser.last_sign_in_at ?? null,
          full_name: profile?.full_name ??
            authUser.user_metadata?.full_name ??
            authUser.user_metadata?.name ??
            null,
          phone: profile?.phone ?? null,
          starlink_id: profile?.starlink_id ?? null,
          portal_account: account,
        };
      }).filter((item) => {
        if (!searchTerm) return true;

        return [
          item.email,
          item.full_name,
          item.phone,
          item.starlink_id,
          item.id,
        ].some((value) =>
          typeof value === "string" &&
          value.toLowerCase().includes(searchTerm)
        );
      });

      const [
        { data: staffRows, error: staffListError },
        { data: investorRows, error: investorListError },
      ] = await Promise.all([
        supabaseAdmin
          .from("staff")
          .select("id, employee_number, full_name, role, status")
          .is("deleted_at", null)
          .order("full_name", { ascending: true })
          .limit(500),

        supabaseAdmin
          .from("investors")
          .select("id, investor_number, name, status")
          .is("deleted_at", null)
          .order("name", { ascending: true })
          .limit(500),
      ]);

      if (staffListError || investorListError) {
        console.error(
          "Employee/investor list retrieval failed:",
          staffListError?.message ?? investorListError?.message,
        );

        return jsonResponse(
          500,
          { error: "Unable to retrieve employee and investor records." },
          origin,
        );
      }

      const {data:funderRows,error:funderListError}=await supabaseAdmin.from("funding_parties").select("id,legal_name,contact_name,email,phone,party_type,status,kyc_status").order("legal_name",{ascending:true}).limit(500);
      if(funderListError)return jsonResponse(500,{error:"Unable to retrieve short-term funder records."},origin);

      // Return funder-to-portal links independently of the paginated auth user list.
      // This guarantees the Employee Register can identify a funder's active portal account.
      const { data: funderAccountRows, error: funderAccountError } = await supabaseAdmin
        .from("personal_portal_accounts")
        .select("funder_id,user_id,account_status")
        .not("funder_id", "is", null);

      if (funderAccountError) {
        console.error("Funder portal account list failed:", funderAccountError.message);
        return jsonResponse(500, { error: "Unable to retrieve short-term funder portal links." }, origin);
      }

      const funderUserIds = (funderAccountRows ?? []).map((account) => account.user_id);
      const { data: funderProfileRows, error: funderProfileError } = funderUserIds.length
        ? await supabaseAdmin.from("profiles").select("id,username,full_name").in("id", funderUserIds)
        : { data: [], error: null };

      if (funderProfileError) {
        console.error("Funder portal profile list failed:", funderProfileError.message);
        return jsonResponse(500, { error: "Unable to retrieve short-term funder login names." }, origin);
      }

      const funderProfilesById = new Map((funderProfileRows ?? []).map((profile) => [profile.id, profile]));
      const funderPortalAccounts = (funderAccountRows ?? []).map((account) => ({
        ...account,
        username: funderProfilesById.get(account.user_id)?.username ?? null,
        full_name: funderProfilesById.get(account.user_id)?.full_name ?? null,
      }));
      return jsonResponse(
        200,
        {
          success: true,
          page: requestedPage,
          per_page: requestedPerPage,
          has_more: authUsers.length === requestedPerPage,
          search_applies_to_current_page: true,
          users,
          staff: staffRows ?? [],
          investors: investorRows ?? [],
          funders: funderRows ?? [],
          funder_portal_accounts: funderPortalAccounts,
        },
        origin,
      );
    }

    if (action === "create_staff") {
      const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
      const employeeNumber = typeof body.employee_number === "string" ? body.employee_number.trim() : "";
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const phone = typeof body.phone === "string" ? body.phone.trim() : "";
      const role = typeof body.role === "string" && body.role.trim() ? body.role.trim() : "Employee";
      if (!fullName || fullName.length > 150 || !employeeNumber || employeeNumber.length > 40) return jsonResponse(400, { error: "Full name and employee number are required." }, origin);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse(400, { error: "Enter a valid email address." }, origin);
      const { data: employee, error } = await supabaseAdmin.from("staff").insert({
        full_name: fullName, employee_number: employeeNumber, email: email || null, phone: phone || null,
        role, status: "active", start_date: typeof body.start_date === "string" && body.start_date ? body.start_date : new Date().toISOString().slice(0, 10),
        address: typeof body.address === "string" && body.address.trim() ? body.address.trim().slice(0, 250) : null,
        payment_method: typeof body.payment_method === "string" && body.payment_method ? body.payment_method : null,
        notes: "Created through STARLINK Employee Portal Access"
      }).select("id,employee_number,full_name,email,phone,role,status,start_date,address,payment_method").single();
      if (error) {
        if (error.code === "23505") return jsonResponse(409, { error: "That employee number already exists." }, origin);
        console.error("Employee creation failed:", error.message);
        return jsonResponse(500, { error: "Unable to create employee record." }, origin);
      }
      await writeAuditLog({ actor: user.id, action: "EMPLOYEE_RECORD_CREATED", entityId: String(employee.id), before: null, after: employee, ipAddress: request.headers.get("x-forwarded-for"), deviceInfo: request.headers.get("user-agent") });
      return jsonResponse(200, { success: true, employee, message: "Employee record created. Create their portal login separately when ready." }, origin);
    }

    if (action === "update_staff") {
      const staffId = Number(body.staff_id);
      const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const phone = typeof body.phone === "string" ? body.phone.trim() : "";
      const role = typeof body.role === "string" && body.role.trim() ? body.role.trim() : "Employee";
      const status = body.status === "inactive" ? "inactive" : "active";
      if (!Number.isSafeInteger(staffId) || staffId <= 0 || !fullName || fullName.length > 150) return jsonResponse(400, { error: "Select an employee and enter a valid full name." }, origin);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse(400, { error: "Enter a valid email address." }, origin);
      const { data: before, error: findError } = await supabaseAdmin.from("staff").select("id,employee_number,full_name,email,phone,role,status,start_date,address,payment_method,deleted_at").eq("id", staffId).is("deleted_at", null).maybeSingle();
      if (findError || !before) return jsonResponse(404, { error: "Employee record not found." }, origin);
      const update = {
        full_name: fullName, email: email || null, phone: phone || null, role, status,
        start_date: typeof body.start_date === "string" && body.start_date ? body.start_date : null,
        address: typeof body.address === "string" && body.address.trim() ? body.address.trim().slice(0, 250) : null,
        payment_method: typeof body.payment_method === "string" && body.payment_method ? body.payment_method : null,
        end_date: status === "inactive" && before.status === "active" ? new Date().toISOString().slice(0, 10) : status === "active" ? null : undefined,
        updated_at: new Date().toISOString(), updated_by: user.id
      };
      if (update.end_date === undefined) delete (update as Record<string, unknown>).end_date;
      const { data: employee, error } = await supabaseAdmin.from("staff").update(update).eq("id", staffId).select("id,employee_number,full_name,email,phone,role,status,start_date,end_date,address,payment_method").single();
      if (error) {
        console.error("Employee update failed:", error.message);
        return jsonResponse(500, { error: "Unable to update employee record." }, origin);
      }
      await writeAuditLog({ actor: user.id, action: "EMPLOYEE_RECORD_UPDATED", entityId: String(staffId), before, after: employee, ipAddress: request.headers.get("x-forwarded-for"), deviceInfo: request.headers.get("user-agent") });
      return jsonResponse(200, { success: true, employee, message: "Employee record updated." }, origin);
    }

    if (action === "provision_employee_login") {
      const staffId = Number(body.staff_id);
      if (!validId(staffId)) return jsonResponse(400, { error: "A valid employee record is required." }, origin);
      const { data: staff, error: staffError } = await supabaseAdmin.from("staff")
        .select("id,full_name,email,phone,status,deleted_at").eq("id", staffId).maybeSingle();
      if (staffError) return jsonResponse(500, { error: "Unable to load employee details." }, origin);
      if (!staff || staff.deleted_at || staff.status !== "active") return jsonResponse(409, { error: "Only active employee records can receive automatic portal access." }, origin);
      const email = String(staff.email || "").trim().toLowerCase();
      const phone = String(staff.phone || "").trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse(400, { error: "Add a valid employee email address before creating portal access." }, origin);
      if (phone.replace(/\D/g, "").length < 8) return jsonResponse(400, { error: "Add a valid phone number of at least 8 digits. It will be the temporary first-login password." }, origin);

      const { data: existingLink, error: linkError } = await supabaseAdmin.from("personal_portal_accounts")
        .select("id,user_id,account_status").eq("staff_id", staffId).maybeSingle();
      if (linkError) return jsonResponse(500, { error: "Unable to check existing employee portal access." }, origin);

      let authUser: any;
      if (existingLink) {
        const { data: currentUser, error: getUserError } = await supabaseAdmin.auth.admin.getUserById(existingLink.user_id);
        if (getUserError || !currentUser.user) return jsonResponse(500, { error: "The employee portal account could not be retrieved." }, origin);
        const currentMetadata = currentUser.user.user_metadata || {};
        const { data: updated, error: updateAuthError } = await supabaseAdmin.auth.admin.updateUserById(existingLink.user_id, {
          email, password: phone, email_confirm: true,
          user_metadata: { ...currentMetadata, full_name: staff.full_name, portal_username: email, account_type: "employee", must_change_password: false }
        });
        if (updateAuthError || !updated.user) return jsonResponse(409, { error: updateAuthError?.message || "Unable to update employee sign-in details." }, origin);
        authUser = updated.user;
        const { error: activateError } = await supabaseAdmin.from("personal_portal_accounts").update({ account_status: "active" }).eq("id", existingLink.id);
        if (activateError) return jsonResponse(500, { error: "Login details updated, but portal access could not be activated. Contact an administrator." }, origin);
      } else {
        const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
          email, password: phone, email_confirm: true,
          user_metadata: { full_name: staff.full_name, portal_username: email, account_type: "employee", must_change_password: false }
        });
        if (createError || !created.user) return jsonResponse(409, { error: createError?.message || "Unable to create the employee login. Check whether the email is already registered." }, origin);
        authUser = created.user;
        const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
          id: authUser.id, full_name: staff.full_name, email, phone, username: email
        }, { onConflict: "id" });
        if (profileError) {
          await supabaseAdmin.auth.admin.deleteUser(authUser.id);
          return jsonResponse(500, { error: "Could not save the employee login profile." }, origin);
        }
        const { error: accountError } = await supabaseAdmin.from("personal_portal_accounts").insert({
          user_id: authUser.id, staff_id: staff.id, investor_id: null, funder_id: null, account_status: "active"
        });
        if (accountError) {
          await supabaseAdmin.auth.admin.deleteUser(authUser.id);
          return jsonResponse(409, { error: "The employee login could not be linked to the employee record." }, origin);
        }
      }

      const { error: profileUpdateError } = await supabaseAdmin.from("profiles").upsert({
        id: authUser.id, full_name: staff.full_name, email, phone, username: email
      }, { onConflict: "id" });
      if (profileUpdateError) return jsonResponse(500, { error: "Login created, but the employee profile could not be synchronized." }, origin);

      await writeAuditLog({
        actor: user.id, action: "EMPLOYEE_EMAIL_PHONE_LOGIN_PROVISIONED",
        entityId: String(staffId), before: null,
        after: { employee_id: staffId, email, initial_password_set_to_phone: true, must_change_password: false },
        ipAddress: request.headers.get("x-forwarded-for"), deviceInfo: request.headers.get("user-agent")
      });
      return jsonResponse(200, {
        success: true, message: "Employee portal login is ready. The employee may keep the phone-number password or change it at any time.",
        credentials: { email, initial_password: phone, must_change_password: false }
      }, origin);
    }

    if (action === "provision_investor_login") {
      const investorId = Number(body.investor_id);
      if (!validId(investorId)) return jsonResponse(400, { error: "A valid investor record is required." }, origin);

      const { data: investor, error: investorError } = await supabaseAdmin
        .from("investors")
        .select("id,name,email,phone,status,deleted_at")
        .eq("id", investorId)
        .maybeSingle();
      if (investorError) return jsonResponse(500, { error: "Unable to load investor details." }, origin);
      if (!investor || investor.deleted_at) return jsonResponse(404, { error: "Investor record not found." }, origin);

      // Inactive investors may still access their own historical investment and earnings records.
      const email = String(investor.email || "").trim().toLowerCase();
      const rawPhone = String(investor.phone || "").trim().replace(/[Oo]/g, "0");
      let phone = rawPhone.replace(/\D/g, "");
      if (phone.startsWith("254") && phone.length === 12) phone = "0" + phone.slice(3);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonResponse(400, { error: "Add a valid email address to the investor record first." }, origin);
      if (!/^0[17]\d{8}$/.test(phone)) return jsonResponse(400, { error: "The investor record must contain a valid Kenyan mobile number (07... or 01...). Correct the investor record first." }, origin);

      const { data: existingLink, error: linkError } = await supabaseAdmin
        .from("personal_portal_accounts")
        .select("id,user_id,staff_id,investor_id,account_status")
        .eq("investor_id", investorId)
        .maybeSingle();
      if (linkError) return jsonResponse(500, { error: "Unable to check existing investor portal access." }, origin);

      const { data: authList, error: authListError } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (authListError) return jsonResponse(500, { error: "Unable to check existing login email addresses." }, origin);
      const matchingAuth = (authList.users || []).find((item: any) => String(item.email || "").toLowerCase() === email) || null;

      let targetUserId: string;
      let authUser: any;
      if (existingLink) {
        if (matchingAuth && matchingAuth.id !== existingLink.user_id) {
          const { data: conflictingLink, error: conflictError } = await supabaseAdmin
            .from("personal_portal_accounts")
            .select("id")
            .eq("user_id", matchingAuth.id)
            .maybeSingle();
          if (conflictError) return jsonResponse(500, { error: "Unable to verify the existing email account." }, origin);
          if (conflictingLink) return jsonResponse(409, { error: "This investor email is already linked to another portal account. Resolve that account link before proceeding." }, origin);

          const { error: moveError } = await supabaseAdmin.from("personal_portal_accounts")
            .update({ user_id: matchingAuth.id, account_status: "active", updated_at: new Date().toISOString() })
            .eq("id", existingLink.id);
          if (moveError) return jsonResponse(409, { error: "Unable to move the investor portal link to the account using the investor-record email." }, origin);
          await supabaseAdmin.from("notifications").update({ recipient_user_id: matchingAuth.id }).eq("recipient_user_id", existingLink.user_id);
          targetUserId = matchingAuth.id;
          const { data: refreshed, error: refreshError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
            password: phone, email_confirm: true,
            user_metadata: { ...(matchingAuth.user_metadata || {}), full_name: investor.name, portal_username: email, account_type: "investor", must_change_password: false }
          });
          if (refreshError || !refreshed.user) return jsonResponse(500, { error: "Portal link moved, but investor login details could not be synchronized. Contact the administrator." }, origin);
          authUser = refreshed.user;
        } else {
          targetUserId = existingLink.user_id;
          const { data: updated, error: updateError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
            email, password: phone, email_confirm: true,
            user_metadata: { ...(matchingAuth?.user_metadata || {}), full_name: investor.name, portal_username: email, account_type: "investor", must_change_password: false }
          });
          if (updateError || !updated.user) return jsonResponse(409, { error: updateError?.message || "Unable to update investor sign-in details." }, origin);
          authUser = updated.user;
          await supabaseAdmin.from("personal_portal_accounts").update({ account_status: "active" }).eq("id", existingLink.id);
        }
      } else if (matchingAuth) {
        const { data: conflictingLink, error: conflictError } = await supabaseAdmin
          .from("personal_portal_accounts").select("id").eq("user_id", matchingAuth.id).maybeSingle();
        if (conflictError) return jsonResponse(500, { error: "Unable to verify the existing email account." }, origin);
        if (conflictingLink) return jsonResponse(409, { error: "This email already belongs to another portal account." }, origin);
        targetUserId = matchingAuth.id;
        const { data: updated, error: updateError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, {
          password: phone, email_confirm: true,
          user_metadata: { ...(matchingAuth.user_metadata || {}), full_name: investor.name, portal_username: email, account_type: "investor", must_change_password: false }
        });
        if (updateError || !updated.user) return jsonResponse(409, { error: updateError?.message || "Unable to update investor sign-in details." }, origin);
        authUser = updated.user;
        const { error: accountError } = await supabaseAdmin.from("personal_portal_accounts").insert({
          user_id: targetUserId, staff_id: null, investor_id: investor.id, funder_id: null, account_status: "active"
        });
        if (accountError) return jsonResponse(409, { error: "Login exists, but it could not be linked to this investor record." }, origin);
      } else {
        const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
          email, password: phone, email_confirm: true,
          user_metadata: { full_name: investor.name, portal_username: email, account_type: "investor", must_change_password: false }
        });
        if (createError || !created.user) return jsonResponse(409, { error: createError?.message || "Unable to create the investor login." }, origin);
        authUser = created.user;
        targetUserId = authUser.id;
        const { error: accountError } = await supabaseAdmin.from("personal_portal_accounts").insert({
          user_id: targetUserId, staff_id: null, investor_id: investor.id, funder_id: null, account_status: "active"
        });
        if (accountError) {
          await supabaseAdmin.auth.admin.deleteUser(targetUserId);
          return jsonResponse(409, { error: "The investor login could not be linked to the investor record." }, origin);
        }
      }

      const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
        id: targetUserId, full_name: investor.name, email, phone, username: email
      }, { onConflict: "id" });
      if (profileError) return jsonResponse(500, { error: "Login was prepared, but the investor profile could not be synchronized." }, origin);

      await writeAuditLog({
        actor: user.id, action: "INVESTOR_EMAIL_PHONE_LOGIN_PROVISIONED",
        entityId: String(investorId), before: existingLink ?? null,
        after: { investor_id: investorId, user_id: targetUserId, email, investor_status: investor.status, initial_password_set_to_phone: true },
        ipAddress: request.headers.get("x-forwarded-for"), deviceInfo: request.headers.get("user-agent")
      });
      return jsonResponse(200, {
        success: true,
        message: "Investor portal login is ready. Historical investor records remain available even if the investor record is inactive.",
        credentials: { email, initial_password: phone, must_change_password: false },
        investor_status: investor.status
      }, origin);
    }

    if (action === "create_employee_account") {
      const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const staffId = body.staff_id;
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return jsonResponse(400, { error: "Username must be 3–32 characters and use letters, numbers, dots, underscores or hyphens." }, origin);
      if (password.length < 8 || password.length > 128) return jsonResponse(400, { error: "Set a password between 8 and 128 characters." }, origin);
      if (!validId(staffId)) return jsonResponse(400, { error: "Select a valid employee record." }, origin);
      const { data: staffRecord, error: staffError } = await supabaseAdmin.from("staff").select("id, full_name, phone, status, deleted_at").eq("id", staffId).maybeSingle();
      if (staffError || !staffRecord || staffRecord.deleted_at) return jsonResponse(404, { error: "The active employee record could not be found." }, origin);
      if (staffRecord.status !== "active") return jsonResponse(409, { error: "Only active employees can receive a portal login." }, origin);
      const { data: linked } = await supabaseAdmin.from("personal_portal_accounts").select("user_id").eq("staff_id", staffId).maybeSingle();
      if (linked) return jsonResponse(409, { error: "This employee already has a portal account." }, origin);
      const { data: usernameExists, error: usernameError } = await supabaseAdmin.from("profiles").select("id").ilike("username", username).maybeSingle();
      if (usernameError) return jsonResponse(500, { error: "Unable to check username availability." }, origin);
      if (usernameExists) return jsonResponse(409, { error: "That username is already in use. Choose another." }, origin);
      const internalEmail = username + "@portal.starlink.invalid";
      const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: internalEmail, password, email_confirm: true,
        user_metadata: { full_name: staffRecord.full_name, portal_username: username, account_type: "employee" }
      });
      if (createError || !created.user) return jsonResponse(409, { error: createError?.message ?? "Unable to create the employee login." }, origin);
      const newUser = created.user;
      const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
        id: newUser.id, full_name: staffRecord.full_name, email: internalEmail, phone: staffRecord.phone ?? null, username
      }, { onConflict: "id" });
      if (profileError) {
        await supabaseAdmin.auth.admin.deleteUser(newUser.id);
        return jsonResponse(500, { error: "Could not save the employee login profile." }, origin);
      }
      const { data: account, error: accountError } = await supabaseAdmin.from("personal_portal_accounts").insert({
        user_id: newUser.id, staff_id: staffRecord.id, investor_id: null, account_status: "active"
      }).select().single();
      if (accountError) {
        await supabaseAdmin.auth.admin.deleteUser(newUser.id);
        return jsonResponse(409, { error: "The portal account could not be linked to this employee." }, origin);
      }
      await writeAuditLog({ actor: user.id, action: "PORTAL_EMPLOYEE_ACCOUNT_CREATED", entityId: account.id, before: null, after: { ...account, username }, ipAddress: request.headers.get("x-forwarded-for"), deviceInfo: request.headers.get("user-agent") });
      return jsonResponse(200, { success: true, message: "Employee login created. Give the employee their username and temporary password securely.", account: { ...account, username } }, origin);
    }

    if (action === "create_funder_account") {
      const username=typeof body.username==="string"?body.username.trim().toLowerCase():"";
      const password=typeof body.password==="string"?body.password:"";
      const funderId=body.funder_id;
      if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username))return jsonResponse(400,{error:"Username must be 3–32 characters and use letters, numbers, dots, underscores or hyphens."},origin);
      if(password.length<8||password.length>128)return jsonResponse(400,{error:"Set a password between 8 and 128 characters."},origin);
      if(!validId(funderId))return jsonResponse(400,{error:"Select a valid short-term funder profile."},origin);
      const {data:funder,error:funderError}=await supabaseAdmin.from("funding_parties").select("id,legal_name,email,phone,status").eq("id",funderId).maybeSingle();
      if(funderError||!funder)return jsonResponse(404,{error:"The short-term funder profile was not found."},origin);
      if(funder.status==="closed"||funder.status==="suspended")return jsonResponse(409,{error:"A closed or suspended funder cannot receive a portal login."},origin);
      const {data:linked}=await supabaseAdmin.from("personal_portal_accounts").select("user_id").eq("funder_id",funderId).maybeSingle();
      if(linked)return jsonResponse(409,{error:"This funder already has a portal login."},origin);
      const {data:usernameExists,error:usernameError}=await supabaseAdmin.from("profiles").select("id").ilike("username",username).maybeSingle();
      if(usernameError)return jsonResponse(500,{error:"Unable to check username availability."},origin);
      if(usernameExists)return jsonResponse(409,{error:"That username is already in use. Choose another."},origin);
      const internalEmail=username+"@portal.starlink.invalid";
      const {data:created,error:createError}=await supabaseAdmin.auth.admin.createUser({email:internalEmail,password,email_confirm:true,user_metadata:{full_name:funder.legal_name,portal_username:username,account_type:"short_term_funder"}});
      if(createError||!created.user)return jsonResponse(409,{error:createError?.message??"Unable to create the funder login."},origin);
      const newUser=created.user;
      const {error:profileError}=await supabaseAdmin.from("profiles").upsert({id:newUser.id,full_name:funder.legal_name,email:internalEmail,phone:funder.phone??null,username},{onConflict:"id"});
      if(profileError){await supabaseAdmin.auth.admin.deleteUser(newUser.id);return jsonResponse(500,{error:"Could not save the funder login profile."},origin);}
      const {data:account,error:accountError}=await supabaseAdmin.from("personal_portal_accounts").insert({user_id:newUser.id,staff_id:null,investor_id:null,funder_id:funder.id,account_status:"active"}).select().single();
      if(accountError){await supabaseAdmin.auth.admin.deleteUser(newUser.id);return jsonResponse(409,{error:"The portal account could not be linked to this funder."},origin);}
      await writeAuditLog({actor:user.id,action:"PORTAL_FUNDER_ACCOUNT_CREATED",entityId:account.id,before:null,after:{...account,username},ipAddress:request.headers.get("x-forwarded-for"),deviceInfo:request.headers.get("user-agent")});
      return jsonResponse(200,{success:true,message:"Short-term funder login created. Share the username and temporary password securely.",account:{...account,username}},origin);
    }

    if (action === "reset_funder_email_phone_login") {
      const funderId = body.funder_id;
      if (!validId(funderId)) return jsonResponse(400, { error: "Invalid funder record." }, origin);
      const { data: funder, error: funderError } = await supabaseAdmin
        .from("funding_parties").select("id,legal_name,email,phone,status").eq("id", funderId).maybeSingle();
      if (funderError || !funder) return jsonResponse(404, { error: "Funder record not found." }, origin);
      const email = String(funder.email || "").trim().toLowerCase();
      const phone = String(funder.phone || "").replace(/\\s+/g, "");
      if (!email || !email.includes("@")) return jsonResponse(400, { error: "A valid funder email address is required." }, origin);
      if (phone.replace(/\\D/g, "").length < 8) return jsonResponse(400, { error: "A valid funder phone number is required before it can be used as the password." }, origin);
      const { data: link, error: linkError } = await supabaseAdmin.from("personal_portal_accounts")
        .select("id,user_id,account_status").eq("funder_id", funderId).maybeSingle();
      if (linkError || !link) return jsonResponse(404, { error: "No portal account is linked to this funder." }, origin);
      const { data: authData, error: authError } = await supabaseAdmin.auth.admin.getUserById(link.user_id);
      if (authError || !authData.user) return jsonResponse(404, { error: "The linked authentication account could not be found." }, origin);
      const { data: updated, error: updateError } = await supabaseAdmin.auth.admin.updateUserById(link.user_id, {
        email, password: phone, email_confirm: true,
        user_metadata: { ...(authData.user.user_metadata || {}), full_name: funder.legal_name, portal_username: email, account_type: "short_term_funder", must_change_password: true }
      });
      if (updateError || !updated.user) return jsonResponse(409, { error: updateError?.message || "Unable to update funder email and password." }, origin);
      const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
        id: link.user_id, full_name: funder.legal_name, email, phone: funder.phone, username: email
      }, { onConflict: "id" });
      if (profileError) return jsonResponse(500, { error: "Authentication updated, but the profile contact details could not be synchronized." }, origin);
      const { error: activateError } = await supabaseAdmin.from("personal_portal_accounts")
        .update({ account_status: "active", updated_at: new Date().toISOString() }).eq("id", link.id);
      if (activateError) return jsonResponse(500, { error: "Credentials updated, but portal access could not be activated." }, origin);
      await writeAuditLog({ actor: user.id, action: "PORTAL_FUNDER_EMAIL_PHONE_PASSWORD_RESET", entityId: link.id,
        before: { user_id: link.user_id, email: authData.user.email, password_changed: false },
        after: { user_id: link.user_id, email, password_changed: true, reset_at: new Date().toISOString() },
        ipAddress: request.headers.get("x-forwarded-for"), deviceInfo: request.headers.get("user-agent") });
      return jsonResponse(200, { success: true, email, phone, message: "Funder login reset. Use the registered email and phone number as the initial password." }, origin);
    }

    // =====================================================
    // ACTIONS BELOW REQUIRE A TARGET USER ID
    // =====================================================

    const targetUserId = body.user_id;

    if (
      typeof targetUserId !== "string" ||
      targetUserId.trim().length === 0
    ) {
      return jsonResponse(
        400,
        { error: "A valid target user_id is required." },
        origin,
      );
    }

    // Confirm that the target is an existing Supabase Auth user.
    const {
      data: { user: targetUser },
      error: targetUserError,
    } = await supabaseAdmin.auth.admin.getUserById(targetUserId);

    if (targetUserError || !targetUser) {
      return jsonResponse(
        404,
        { error: "The target Supabase user was not found." },
        origin,
      );
    }

    const { data: existing, error: existingError } = await supabaseAdmin
      .from("personal_portal_accounts")
      .select("*")
      .eq("user_id", targetUserId)
      .maybeSingle();

    if (existingError) {
      console.error("Account lookup failed:", existingError.message);

      return jsonResponse(
        500,
        { error: "Unable to retrieve the portal account." },
        origin,
      );
    }

    const before = existing ?? null;

    if (action === "reset_password") {
      const newPassword = typeof body.new_password === "string" ? body.new_password : "";
      if (newPassword.length < 8 || newPassword.length > 128) {
        return jsonResponse(400, { error: "Set a password between 8 and 128 characters." }, origin);
      }
      if (!existing) {
        return jsonResponse(404, { error: "No personal portal account exists for this user." }, origin);
      }
      if (targetUserId === user.id) {
        return jsonResponse(400, { error: "Use your own account security settings to change your password." }, origin);
      }
      const requestedUsername = typeof body.username === "string" ? body.username.trim() : "";
      const isFunderAccount = existing.funder_id !== null && existing.funder_id !== undefined;
      if (isFunderAccount && (!requestedUsername || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(requestedUsername))) {
        return jsonResponse(400, { error: "Enter a valid email address for this short-term funder." }, origin);
      }
      const authUpdate: Record<string, unknown> = { password: newPassword };
      if (isFunderAccount) {
        authUpdate.email = requestedUsername.toLowerCase();
        authUpdate.email_confirm = true;
      }
      const { error: passwordError } = await supabaseAdmin.auth.admin.updateUserById(targetUserId, authUpdate);
      if (passwordError) {
        console.error("Portal password reset failed:", passwordError.message);
        return jsonResponse(500, { error: passwordError.message || "Unable to reset this portal password." }, origin);
      }
      if (isFunderAccount) {
        const { error: profileError } = await supabaseAdmin.from("profiles")
          .update({ email: requestedUsername.toLowerCase(), username: requestedUsername.toLowerCase() })
          .eq("id", targetUserId);
        if (profileError) return jsonResponse(500, { error: "Password/email updated, but the portal profile email could not be synchronized." }, origin);
      } else if (requestedUsername) {
        const { error: profileError } = await supabaseAdmin.from("profiles")
          .update({ username: requestedUsername })
          .eq("id", targetUserId);
        if (profileError) return jsonResponse(500, { error: "Password updated, but the portal username could not be synchronized." }, origin);
      }
      const { error: auditError } = await supabaseAdmin.from("audit_log").insert({
        actor: user.id,
        action: "PORTAL_ACCOUNT_PASSWORD_RESET",
        module: "Personal Portal Accounts",
        entity_id: existing.id,
        record_before: { user_id: targetUserId, password_changed: false },
        record_after: { user_id: targetUserId, password_changed: true, reset_at: new Date().toISOString() },
        changed_fields: isFunderAccount ? ["email", "password"] : ["username", "password"],
        reason: "Administrator-initiated portal password reset",
        ip_address: request.headers.get("x-forwarded-for"),
        device_info: request.headers.get("user-agent"),
      });
      if (auditError) {
        console.error("Password reset audit failed:", auditError.message);
        return jsonResponse(500, { error: "Password was changed, but the audit record failed. Contact system support." }, origin);
      }
      return jsonResponse(200, { success: true, message: "Portal password reset successfully." }, origin);
    }

    // =====================================================
    // ACTION 2: SUSPEND OR ACTIVATE
    // =====================================================

    if (action === "suspend" || action === "activate") {
      if (!existing) {
        return jsonResponse(
          404,
          { error: "No personal portal account exists for this user." },
          origin,
        );
      }

      const newStatus = action === "suspend" ? "suspended" : "active";

      const { data: updated, error: updateError } = await supabaseAdmin
        .from("personal_portal_accounts")
        .update({
          account_status: newStatus,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", targetUserId)
        .select()
        .single();

      if (updateError || !updated) {
        console.error("Account status update failed:", updateError?.message);

        return jsonResponse(
          500,
          { error: "Unable to update the portal account status." },
          origin,
        );
      }

      await writeAuditLog({
        actor: user.id,
        action: `PORTAL_ACCOUNT_${action.toUpperCase()}`,
        entityId: updated.id,
        before,
        after: updated,
        ipAddress: request.headers.get("x-forwarded-for"),
        deviceInfo: request.headers.get("user-agent"),
      });

      return jsonResponse(
        200,
        {
          success: true,
          message: `Portal account ${newStatus} successfully.`,
          account: updated,
        },
        origin,
      );
    }

    // =====================================================
    // ACTION 3: LINK EMPLOYEE AND/OR INVESTOR
    // =====================================================

    if (action === "link") {
      const requestedStaffId = body.staff_id;
      const requestedInvestorId = body.investor_id;
      const requestedFunderId = body.funder_id;

      if (
        requestedStaffId !== undefined &&
        requestedStaffId !== null &&
        !validId(requestedStaffId)
      ) {
        return jsonResponse(
          400,
          { error: "staff_id must be a positive integer." },
          origin,
        );
      }

      if (
        requestedInvestorId !== undefined &&
        requestedInvestorId !== null &&
        !validId(requestedInvestorId)
      ) {
        return jsonResponse(
          400,
          { error: "investor_id must be a positive integer." },
          origin,
        );
      }

      if (requestedFunderId !== undefined && requestedFunderId !== null && !validId(requestedFunderId)) {
        return jsonResponse(400,{error:"funder_id must be a positive integer."},origin);
      }

      // Preserve existing links when a field is omitted.
      const staffId = requestedStaffId === undefined
        ? existing?.staff_id ?? null
        : requestedStaffId;

      const investorId = requestedInvestorId === undefined
        ? existing?.investor_id ?? null
        : requestedInvestorId;
      const funderId = requestedFunderId === undefined
        ? existing?.funder_id ?? null
        : requestedFunderId;

      if (staffId === null && investorId === null && funderId === null) {
        return jsonResponse(400,{error:"Link at least one employee, equity investor or short-term funder record."},origin);
      }

      if (staffId !== null) {
        const { data: staffRecord, error: staffError } = await supabaseAdmin
          .from("staff")
          .select("id, status, deleted_at")
          .eq("id", staffId)
          .maybeSingle();

        if (staffError || !staffRecord || staffRecord.deleted_at) {
          return jsonResponse(
            404,
            { error: "The employee record was not found or is deleted." },
            origin,
          );
        }
      }

      if (investorId !== null) {
        const { data: investorRecord, error: investorError } =
          await supabaseAdmin
            .from("investors")
            .select("id, status, deleted_at")
            .eq("id", investorId)
            .maybeSingle();

        if (
          investorError ||
          !investorRecord ||
          investorRecord.deleted_at
        ) {
          return jsonResponse(
            404,
            { error: "The investor record was not found or is deleted." },
            origin,
          );
        }
      }

      if (funderId !== null) {
        const {data:funderRecord,error:funderError}=await supabaseAdmin.from("funding_parties").select("id,status").eq("id",funderId).maybeSingle();
        if(funderError||!funderRecord||["closed","suspended"].includes(funderRecord.status))return jsonResponse(404,{error:"The short-term funder record was not found or is inactive."},origin);
      }

      const accountPayload = {
        user_id: targetUserId,
        staff_id: staffId,
        investor_id: investorId,
        funder_id: funderId,
        account_status: existing?.account_status ?? "active",
        updated_at: new Date().toISOString(),
      };

      const { data: saved, error: saveError } = await supabaseAdmin
        .from("personal_portal_accounts")
        .upsert(accountPayload, { onConflict: "user_id" })
        .select()
        .single();

      if (saveError || !saved) {
        console.error("Account linking failed:", saveError?.message);

        return jsonResponse(
          409,
          {
            error:
              "Unable to link this account. The employee or investor record may already belong to another portal account.",
          },
          origin,
        );
      }

      await writeAuditLog({
        actor: user.id,
        action: "PORTAL_ACCOUNT_LINKED",
        entityId: saved.id,
        before,
        after: saved,
        ipAddress: request.headers.get("x-forwarded-for"),
        deviceInfo: request.headers.get("user-agent"),
      });

      return jsonResponse(
        200,
        {
          success: true,
          message: "Personal portal account linked successfully.",
          account: saved,
        },
        origin,
      );
    }

    return jsonResponse(
      400,
      {
        error: "Unsupported action. Use list_users, link, suspend or activate.",
      },
      origin,
    );
  } catch (error) {
    console.error("Personal portal account function error:", error);

    return jsonResponse(
      500,
      {
        error: error instanceof Error
          ? error.message
          : "An unexpected server error occurred.",
      },
      origin,
    );
  }
});
