import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
const URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const out=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"Method not allowed."},405);
 try{
  const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"").trim();
  if(!token)return out({error:"Authentication required."},401);
  const admin=createClient(URL,SERVICE,{auth:{persistSession:false,autoRefreshToken:false}});
  const auth=await admin.auth.getUser(token); if(auth.error||!auth.data.user)return out({error:"Invalid session."},401);
  const user=auth.data.user;
  const client=createClient(URL,ANON,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false,autoRefreshToken:false}});
  const body=await req.json(); const action=String(body.action||"");
  const perm=async(kind:"view"|"create"|"edit"|"approve"|"export")=>{
    const map={view:"portal_management_can_view",create:"portal_management_can_create",edit:"portal_management_can_edit",approve:"portal_management_has_permission",export:"portal_management_can_view"} as const;
    const args=kind==="approve"?{p_module:"Funding",p_permission:"approve"}:{p_module:"Funding"};
    const {data,error}=await client.rpc(map[kind],args);
    return !error&&data===true;
  };
  const need=async(kind:"view"|"create"|"edit"|"approve"|"export")=>await perm(kind);
  const audit=async(type:string,id:number,verb:string,before:unknown,after:unknown)=>{
    const {error}=await admin.from("funding_audit_log").insert({entity_type:type,entity_id:id,action:verb,before_data:before??null,after_data:after??null,actor_id:user.id});
    if(error)console.error("Funding audit log failed",error);
  };

  const dateOnly=(value:unknown)=>{const d=new Date(String(value));if(Number.isNaN(d.getTime()))throw new Error("Invalid funding date.");return d.toISOString().slice(0,10);};
  const shiftDate=(value:string,days:number)=>{const d=new Date(value+"T00:00:00.000Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);};
  const computeFundingSchedule=(signedAt:string,terms:any,legacyDays:number)=>{
    const cfg=terms?.configuration_snapshot||{},dates=cfg.dates||{},m=cfg.maturity||{};
    const signedDay=dateOnly(signedAt);
    const configuredStart=dates.start_date?dateOnly(dates.start_date):signedDay;
    const start=configuredStart>signedDay?configuredStart:signedDay;
    const days=Math.max(1,Number(legacyDays||terms?.term_days||120));
    const funding=cfg.funding||{},unit=String(funding.duration_unit||"days"),value=Number(funding.duration_value||0);
    const expectedDays=Math.round(value*({days:1,weeks:7,months:30.4375}[unit]||1));
    const useConfiguredDuration=value>0&&Math.abs(expectedDays-days)<=1;
    const addMonthsClamped=(day:string,months:number)=>{const original=new Date(day+"T00:00:00.000Z"),year=original.getUTCFullYear(),month=original.getUTCMonth()+months,dayOfMonth=original.getUTCDate(),lastDay=new Date(Date.UTC(year,month+1,0)).getUTCDate();return new Date(Date.UTC(year,month,Math.min(dayOfMonth,lastDay))).toISOString().slice(0,10);};
    let maturity=dates.maturity_date_rule==="fixed_date"&&dates.fixed_maturity_date?dateOnly(dates.fixed_maturity_date):useConfiguredDuration&&unit==="months"?addMonthsClamped(start,value):useConfiguredDuration&&unit==="weeks"?shiftDate(start,value*7):shiftDate(start,days);
    if(dates.maturity_date_rule==="month_end"){
      const next=new Date(maturity+"T00:00:00.000Z");next.setUTCMonth(next.getUTCMonth()+1,0);maturity=next.toISOString().slice(0,10);
    }
    if(maturity<start)throw new Error("Configured maturity date cannot be before the funding start date.");
    const holidays=new Set((Array.isArray(m.holidays)?m.holidays:[]).map((x:any)=>typeof x==="string"?x:String(x?.date||"")).filter(Boolean));
    const weekend=(day:string)=>{const n=new Date(day+"T00:00:00.000Z").getUTCDay();return n===0||n===6;};
    const business=(day:string)=>!(m.weekend_treatment==="next_business_day"&&weekend(day))&&!(m.public_holiday_treatment==="next_business_day"&&holidays.has(day));
    let guard=0;
    while(!business(maturity)&&guard++<370)maturity=shiftDate(maturity,1);
    if(guard>=370)throw new Error("Unable to calculate a business-day maturity date.");
    let cursor=m.start_date_inclusive===false?shiftDate(start,1):start;
    const last=m.end_date_inclusive===false?shiftDate(maturity,-1):maturity;
    let accrualDays=0,iterations=0;
    while(cursor<=last&&iterations++<4000){
      const skipWeekend=m.weekend_treatment==="exclude"&&weekend(cursor);
      const skipHoliday=m.public_holiday_treatment==="exclude"&&holidays.has(cursor);
      if(!skipWeekend&&!skipHoliday)accrualDays++;
      cursor=shiftDate(cursor,1);
    }
    const basis=m.day_count_method||terms?.day_count_basis||"actual_365";
    if(basis==="30_360"&&m.weekend_treatment!=="exclude"&&m.public_holiday_treatment!=="exclude"&&start<=maturity){
      const from=m.start_date_inclusive===false?shiftDate(start,1):start,to=m.end_date_inclusive===false?shiftDate(maturity,-1):maturity;
      if(from<=to){const a=new Date(from+"T00:00:00.000Z"),b=new Date(to+"T00:00:00.000Z");const diff=(b.getUTCFullYear()-a.getUTCFullYear())*360+(b.getUTCMonth()-a.getUTCMonth())*30+(Math.min(b.getUTCDate(),30)-Math.min(a.getUTCDate(),30));accrualDays=Math.max(0,diff+(m.start_date_inclusive!==false?1:0)+(m.end_date_inclusive!==false?1:0)-1);}else accrualDays=0;
    }
    return {start_date:start,maturity_date:maturity,accrual_days:accrualDays,day_count_basis:basis,start_date_inclusive:m.start_date_inclusive!==false,end_date_inclusive:m.end_date_inclusive!==false,weekend_treatment:m.weekend_treatment||"calendar_days",public_holiday_treatment:m.public_holiday_treatment||"calendar_days",holiday_calendar:m.holiday_calendar||"Kenya",holidays:[...holidays]};
  };
  const calculateFundingReturn=async(commit:any)=>{
    const {data,error}=await admin.rpc("funding_calculate_return",{p_principal:Number(commit.principal_amount||0),p_terms:commit.terms_snapshot||{},p_legacy_rate:Number(commit.agreed_return_rate||0),p_legacy_days:Number(commit.term_days||0),p_legacy_return_type:String(commit.return_type||"fixed_total_period"),p_legacy_basis:String(commit.day_count_basis||"actual_365"),p_legacy_tax:Number(commit.tax_rate_snapshot||0),p_legacy_deductions:commit.deductions_snapshot||[]});
    if(error)throw error;return data||{gross_return:0,tax_amount:0,withholding_tax_amount:0,other_charges_amount:0,net_return:0};
  };

  const listTables:Record<string,string>={parties:"funding_parties",opportunities:"funding_opportunities",commitments:"funding_commitments",receipts:"funding_receipts",settlements:"funding_settlements",allocations:"funding_project_allocations",ledger:"funding_liability_ledger",documents:"funding_documents",renewals:"funding_renewal_elections"};
  if(action==="get_configuration"){
    if(!(await need("view")))return out({error:"Funding view permission required."},403);
    const {data,error}=await admin.from("funding_configuration").select("configuration,updated_at,updated_by").eq("id",1).maybeSingle();
    if(error)throw error;
    return out({success:true,configuration:data?.configuration??null,updated_at:data?.updated_at??null});
  }
  if(action==="save_configuration"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const configuration=body.configuration;
    if(!configuration||typeof configuration!=="object"||Array.isArray(configuration)||JSON.stringify(configuration).length>50000)return out({error:"A valid funding configuration under 50 KB is required."},400);
    const f=configuration.funding||{},i=configuration.interest||{},t=configuration.taxes||{};
    const numeric=(v:unknown)=>v===null||v===""||v===undefined?null:Number(v);
    const target=numeric(f.target_amount),min=numeric(f.minimum_contribution),max=numeric(f.maximum_contribution),duration=numeric(f.duration_value),rate=numeric(i.rate),tax=numeric(t.tax_rate),withholding=numeric(t.withholding_tax_rate);
    const maturityCfg=configuration.maturity||{},dateCfg=configuration.dates||{},notificationCfg=configuration.notifications||{},earningsCfg=configuration.earnings_display||{},termsCfg=configuration.terms||{};
    const holidays=maturityCfg.holidays??[],channels=notificationCfg.channels??["email"],reminders=notificationCfg.reminders_days_before??[7,3,1],charges=t.other_charges??[];
    const validDate=(value:unknown)=>{if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+"T00:00:00Z");return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value;};
    if(!["KES","USD","EUR","GBP"].includes(String(f.currency||"KES"))||min===null||min<=0||(target!==null&&target<0)||(max!==null&&max<min)||!Number.isInteger(duration)||duration<1||duration>3650||rate===null||rate<0||rate>1000||!["day","week","month","entire_period"].includes(String(i.rate_period))||!["simple_interest","fixed_period_return","annualised_simple"].includes(String(i.calculation_method))||i.compounding===true||!["days","weeks","months"].includes(String(f.duration_unit))||tax===null||tax<0||tax>100||withholding===null||withholding<0||withholding>100||!["actual_365","actual_360","30_360"].includes(String(maturityCfg.day_count_method||"actual_365"))||!["start_plus_duration","fixed_date","month_end"].includes(String(dateCfg.maturity_date_rule||"start_plus_duration"))||!["calendar_days","next_business_day","exclude"].includes(String(maturityCfg.weekend_treatment||"calendar_days"))||!["calendar_days","next_business_day","exclude"].includes(String(maturityCfg.public_holiday_treatment||"calendar_days"))||!Array.isArray(holidays)||holidays.some((x:any)=>!validDate(typeof x==="string"?x:x?.date))||!Array.isArray(channels)||channels.length===0||channels.some((x:any)=>!["email","sms","whatsapp"].includes(x))||!Array.isArray(reminders)||reminders.some((x:any)=>!Number.isInteger(Number(x))||Number(x)<0||Number(x)>3650)||!Array.isArray(charges)||charges.some((x:any)=>!x||!["fixed","percentage","rate"].includes(String(x.type||"percentage"))||Number(x.amount??x.rate??x.percentage??0)<0)||!["nearest_shilling","nearest_cent","none"].includes(String(earningsCfg.rounding||"nearest_shilling"))||!["start_plus_duration","fixed_date","month_end"].includes(String(dateCfg.maturity_date_rule||"start_plus_duration"))||(dateCfg.maturity_date_rule==="fixed_date"&&(!validDate(dateCfg.fixed_maturity_date)||(dateCfg.start_date&&dateCfg.fixed_maturity_date<dateCfg.start_date)))||(dateCfg.start_date&&!validDate(dateCfg.start_date))||(dateCfg.closing_date&&!validDate(dateCfg.closing_date))||(dateCfg.start_date&&dateCfg.closing_date&&dateCfg.closing_date<dateCfg.start_date)||typeof (termsCfg.eligibility||{})!=="object"||Array.isArray(termsCfg.eligibility||{})||!Array.isArray(termsCfg.conditions||[])||typeof (termsCfg.renewal||{})!=="object"||Array.isArray(termsCfg.renewal||{})||termsCfg.renewal?.automatic===true||!Number.isInteger(Number(termsCfg.renewal?.notice_days??30))||Number(termsCfg.renewal?.notice_days??30)<0||Number(termsCfg.renewal?.notice_days??30)>3650)return out({error:"Check currency, amount limits, duration, interest, supported non-compounding method, date/holiday rules, notification channels, earnings rounding and tax/charge settings."},400);
    if(termsCfg.renewal?.allowed===true){
      const noticeDays=Number(termsCfg.renewal.notice_days??30);
      const configuredDays=Array.isArray(notificationCfg.reminders_days_before)?notificationCfg.reminders_days_before.map((x:any)=>Number(x)):[7,3,1];
      configuration.notifications={...notificationCfg,reminders_days_before:[...new Set([...configuredDays,noticeDays])].sort((a:number,b:number)=>b-a)};
    }
    const {data,error}=await admin.from("funding_configuration").upsert({id:1,configuration,updated_by:user.id,updated_at:new Date().toISOString()},{onConflict:"id"}).select("configuration,updated_at").single();
    if(error)throw error;await audit("configuration",1,"funding_configuration_updated",null,data);
    return out({success:true,configuration:data.configuration,updated_at:data.updated_at});
  }
  if(action==="investor_mark_funding_notification_read"){
    const id=Number(body.id);
    if(!Number.isSafeInteger(id))return out({error:"A valid reminder is required."},400);
    const {data,error}=await admin.from("notifications").update({read_at:new Date().toISOString()})
      .eq("id",id).eq("recipient_user_id",user.id).eq("kind","funding_maturity")
      .is("read_at",null).select("id").maybeSingle();
    if(error)throw error;
    if(!data)return out({error:"Reminder not found or already marked as read."},404);
    return out({success:true,record:data});
  }
  if(action==="investor_signed_agreement_url"){
    const {data:portal}=await admin.from("personal_portal_accounts").select("investor_id,funder_id,account_status").eq("user_id",user.id).maybeSingle();
    if(!portal||portal.account_status!=="active"||(!portal.investor_id&&!portal.funder_id))return out({error:"An active funder portal account is required."},403);
    let funderId=Number(portal.funder_id||0);
    if(!funderId&&portal.investor_id){const {data:party,error}=await admin.from("funding_parties").select("id").eq("investor_id",portal.investor_id).maybeSingle();if(error)throw error;funderId=Number(party?.id||0);}
    const id=Number(body.commitment_id);
    const {data:commit,error}=await admin.from("funding_commitments").select("id,agreement_document_path").eq("id",id).eq("funder_id",funderId).maybeSingle();
    if(error)throw error;
    if(!commit||!commit.agreement_document_path)return out({error:"No signed agreement is available for this funding contract."},404);
    const {data,error:signedError}=await admin.storage.from("funding-private").createSignedUrl(commit.agreement_document_path,300);
    if(signedError)throw signedError;
    return out({success:true,url:data.signedUrl,expires_in:300});
  }
  if(action==="investor_request_renewal"){
    const {data:portal}=await admin.from("personal_portal_accounts").select("investor_id,funder_id,account_status").eq("user_id",user.id).maybeSingle();
    if(!portal||portal.account_status!=="active"||(!portal.investor_id&&!portal.funder_id))return out({error:"An active funder portal account is required."},403);
    let party:any=null;
    if(portal.funder_id){const {data,error}=await admin.from("funding_parties").select("id,kyc_status,status").eq("id",portal.funder_id).maybeSingle();if(error)throw error;party=data;}
    else {const {data,error}=await admin.from("funding_parties").select("id,kyc_status,status").eq("investor_id",portal.investor_id).maybeSingle();if(error)throw error;party=data;}
    if(!party||party.status!=="active"||party.kyc_status!=="verified")return out({error:"Your funder profile must be active with verified KYC."},409);
    const sourceId=Number(body.source_commitment_id),kind=String(body.election_type||"");
    if(!Number.isSafeInteger(sourceId)||!["withdraw","reinvest_principal","reinvest_principal_and_return","reinvest_partial"].includes(kind))return out({error:"Choose a valid maturity instruction."},400);
    const {data:source,error:sourceError}=await admin.from("funding_commitments").select("*").eq("id",sourceId).eq("funder_id",party.id).maybeSingle();
    if(sourceError)throw sourceError;
    if(!source||!["matured","overdue","partially_settled"].includes(source.status))return out({error:"Maturity instructions are available only for matured funding or an outstanding matured balance."},409);
    const sourceConfig=source.terms_snapshot?.configuration_snapshot||{};
    if(source.terms_snapshot?.configuration_snapshot&&sourceConfig.terms?.renewal?.allowed!==true&&kind!=="withdraw")return out({error:"Reinvestment is disabled by the signed funding terms; withdrawal remains available."},409);
    const {data:ledger,error:ledgerError}=await admin.from("funding_liability_ledger").select("entry_type,amount").eq("commitment_id",sourceId);
    if(ledgerError)throw ledgerError;
    const sum=(type:string)=>(ledger||[]).filter((x:any)=>x.entry_type===type).reduce((n:number,x:any)=>n+Number(x.amount),0);
    const outstandingPrincipal=Math.max(0,sum("principal_received")-sum("principal_repaid"));
    const returnBreakdown=await calculateFundingReturn(source);
    const outstandingReturn=Math.max(0,Number(returnBreakdown.net_return||0)-sum("return_paid"));
    let amount:number|null=null,targetId:number|null=null;
    if(kind!=="withdraw"){
      targetId=Number(body.target_opportunity_id);
      if(!Number.isSafeInteger(targetId))return out({error:"Choose an approved new funding opportunity."},400);
      if(kind==="reinvest_principal")amount=outstandingPrincipal;
      else if(kind==="reinvest_principal_and_return")amount=outstandingPrincipal+outstandingReturn;
      else amount=Number(body.requested_amount);
      if(!Number.isFinite(amount)||amount<=0||amount>outstandingPrincipal+outstandingReturn+0.01)return out({error:"The reinvestment amount exceeds your available matured balance."},400);
      const {data:opp,error:oppError}=await admin.from("funding_opportunities").select("*").eq("id",targetId).maybeSingle();
      if(oppError)throw oppError;
      const today=new Date().toISOString().slice(0,10);
      if(!opp||opp.status!=="open"||!opp.legal_gate_cleared_at||!opp.terms_approved_at||opp.opens_on&&opp.opens_on>today||opp.closes_on&&opp.closes_on<today)return out({error:"The selected opportunity is not accepting commitments."},409);
      if(opp.currency_code!==source.currency_code||amount<Number(opp.minimum_commitment)||(opp.maximum_commitment!==null&&amount>Number(opp.maximum_commitment)))return out({error:"The reinvestment amount or currency does not meet the new opportunity terms."},409);
      const {data:existing}=await admin.from("funding_renewal_elections").select("id").eq("source_commitment_id",sourceId).in("status",["pending_review","approved"]).maybeSingle();
      if(existing)return out({error:"A maturity instruction is already being reviewed for this contract."},409);
    } else {
      const {data:existing}=await admin.from("funding_renewal_elections").select("id").eq("source_commitment_id",sourceId).in("status",["pending_review","approved"]).maybeSingle();
      if(existing)return out({error:"A maturity instruction is already being reviewed for this contract."},409);
    }
    if(kind==="withdraw"&&outstandingPrincipal+outstandingReturn<=0)return out({error:"There is no outstanding balance to withdraw."},409);
    const {data,error}=await admin.from("funding_renewal_elections").insert({source_commitment_id:sourceId,funder_id:party.id,election_type:kind,requested_amount:amount,target_opportunity_id:targetId,status:"pending_review",created_by:user.id}).select("*").single();
    if(error)throw error;
    await audit("renewal_election",data.id,"submitted",null,data);
    return out({success:true,record:data,available_principal:outstandingPrincipal,available_return:outstandingReturn});
  }
  if(action==="investor_express_interest"){
    const {data:portal}=await admin.from("personal_portal_accounts").select("investor_id,funder_id,account_status").eq("user_id",user.id).maybeSingle();
    if(!portal||portal.account_status!=="active"||(!portal.investor_id&&!portal.funder_id))return out({error:"An active investor or funder portal account is required."},403);
    const opportunity=Number(body.opportunity_id),principal=Number(body.principal_amount),key=String(body.idempotency_key||"").trim();
    if(!key||key.length>120||!Number.isFinite(principal)||principal<=0)return out({error:"A valid amount and request reference are required."},400);
    const {data:opp}=await admin.from("funding_opportunities").select("*").eq("id",opportunity).maybeSingle();
    const today=new Date().toISOString().slice(0,10);
    if(!opp||opp.status!=="open"||!opp.legal_gate_cleared_at||!opp.terms_approved_at||opp.opens_on&&opp.opens_on>today||opp.closes_on&&opp.closes_on<today)return out({error:"This opportunity is not currently accepting interest."},409);
    if(principal<Number(opp.minimum_commitment)||(opp.maximum_commitment!==null&&principal>Number(opp.maximum_commitment)))return out({error:"Amount is outside the opportunity's approved commitment range."},400);
    const {data:priorKey}=await admin.from("funding_commitments").select("id,status").eq("idempotency_key",key).maybeSingle();
    if(priorKey)return out({success:true,record:priorKey,replayed:true});
    let party:any=null;
    if(portal.funder_id){
      const {data,error}=await admin.from("funding_parties").select("*").eq("id",portal.funder_id).maybeSingle();
      if(error)throw error;party=data;
    }else{
      const {data:investor}=await admin.from("investors").select("id,name,email,phone").eq("id",portal.investor_id).is("deleted_at",null).maybeSingle();
      if(!investor)return out({error:"Linked investor record not found."},404);
      const {data,error}=await admin.from("funding_parties").select("*").eq("investor_id",investor.id).maybeSingle();
      if(error)throw error;party=data;
      if(!party){
        const {data:created,error:createError}=await admin.from("funding_parties").insert({investor_id:investor.id,legal_name:investor.name,contact_name:investor.name,email:investor.email,phone:investor.phone,party_type:"individual",kyc_status:"not_started",status:"draft"}).select("*").single();
        if(createError)throw createError;party=created;
      }
    }
    if(!party)return out({error:"Linked funder profile not found."},404);
    if(party.status!=="active"&&party.status!=="draft")return out({error:"Your funder profile is suspended or closed. Contact management."},403);
    const eligibility=opp.eligibility||{},allowedTypes=eligibility.allowed_party_types||eligibility.party_types;
    if(Array.isArray(allowedTypes)&&allowedTypes.length&&!allowedTypes.includes(party.party_type))return out({error:"Your funder type is not eligible for this opportunity."},403);
    if(eligibility.require_verified_kyc===true&&party.kyc_status!=="verified")return out({error:"Verified KYC is required for this funding opportunity."},403);
    const snapshot={opportunity_id:opp.id,reference_code:opp.reference_code,title:opp.title,funding_purpose:opp.funding_purpose,payment_instructions:opp.payment_instructions,principal_amount:principal,currency_code:opp.currency_code,return_type:opp.return_type,return_rate:Number(opp.proposed_return_rate),day_count_basis:opp.day_count_basis,term_days:Number(opp.term_days),tax_rate:opp.tax_rate,withholding_tax_rate:Number(opp.configuration_snapshot?.taxes?.withholding_tax_rate||0),other_deductions:opp.other_deductions,configuration_snapshot:opp.configuration_snapshot??{},terms_version:opp.terms_version,legal_approval_reference:opp.legal_approval_reference,finance_approval_reference:opp.finance_approval_reference,management_approval_reference:opp.management_approval_reference};
    if(body.consent!==true)return out({error:"Please record your consent before submitting funding interest."},400);
    const consentRecords=[...(Array.isArray(party.consent_records)?party.consent_records:[]),{purpose:"short_term_funding_interest",consented_at:new Date().toISOString(),terms_version:opp.terms_version,actor_user_id:user.id}];
    await admin.from("funding_parties").update({consent_records:consentRecords,updated_at:new Date().toISOString()}).eq("id",party.id);
    const {data,error}=await admin.from("funding_commitments").insert({opportunity_id:opp.id,funder_id:party.id,principal_amount:principal,currency_code:opp.currency_code,agreed_return_rate:opp.proposed_return_rate,term_days:opp.term_days,return_type:opp.return_type,day_count_basis:opp.day_count_basis,tax_rate_snapshot:opp.tax_rate,deductions_snapshot:opp.other_deductions,terms_snapshot:snapshot,terms_version:opp.terms_version,status:"interested",idempotency_key:key,created_by:user.id}).select("*").single();
    if(error)throw error;await audit("commitment",data.id,"investor_interest_submitted",null,data);return out({success:true,record:data,kyc_status:party.kyc_status});
  }
  if(action==="investor_submit_commitment"){
    const {data:portal}=await admin.from("personal_portal_accounts").select("investor_id,funder_id,account_status").eq("user_id",user.id).maybeSingle();
    if(!portal||portal.account_status!=="active"||(!portal.investor_id&&!portal.funder_id))return out({error:"An active short-term funder or investor portal account is required."},403);
    const id=Number(body.id);
    const {data:investorParty}=portal.funder_id
      ? await admin.from("funding_parties").select("id,kyc_status,status").eq("id",portal.funder_id).maybeSingle()
      : await admin.from("funding_parties").select("id,kyc_status,status").eq("investor_id",portal.investor_id).maybeSingle();
    if(!investorParty||investorParty.kyc_status!=="verified"||investorParty.status!=="active")return out({error:"KYC must be verified and your funder profile active before submitting a commitment."},409);
    const {data:before}=await admin.from("funding_commitments").select("*,funding_opportunities(target_amount,status,minimum_commitment,maximum_commitment)").eq("id",id).eq("funder_id",investorParty.id).maybeSingle();
    if(!before||before.status!=="interested")return out({error:"Interest request not found or already submitted."},409);
    if(before.funding_opportunities?.status!=="open")return out({error:"The funding opportunity is no longer open."},409);
    const {data:prior}=await admin.from("funding_commitments").select("principal_amount").eq("opportunity_id",before.opportunity_id).not("status","in",'("cancelled","rejected","interested")');
    const already=(prior||[]).reduce((sum:number,row:any)=>sum+Number(row.principal_amount),0);
    if(already+Number(before.principal_amount)>Number(before.funding_opportunities.target_amount))return out({error:"The remaining approved funding capacity is insufficient."},409);
    const {data,error}=await admin.from("funding_commitments").update({status:"commitment_submitted",updated_at:new Date().toISOString()}).eq("id",id).eq("status","interested").select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Request changed; refresh and retry."},409);
    await audit("commitment",id,"investor_commitment_submitted",before,data);return out({success:true,record:data});
  }
  if(action==="approve_renewal_election"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id);
    const {data:before,error:readError}=await admin.from("funding_renewal_elections").select("*").eq("id",id).maybeSingle();
    if(readError)throw readError;
    if(!before||before.status!=="pending_review")return out({error:"Renewal election is not awaiting review."},409);
    if(before.created_by===user.id)return out({error:"The person who submitted the maturity instruction cannot approve it."},403);
    if(before.election_type==="withdraw"){
      const {data,error}=await admin.from("funding_renewal_elections").update({status:"approved",approved_by:user.id,approved_at:new Date().toISOString(),decision_reason:String(body.reason||"").slice(0,1000)||null,updated_at:new Date().toISOString()}).eq("id",id).eq("status","pending_review").select("*").maybeSingle();
      if(error)throw error;if(!data)return out({error:"Election changed; refresh and retry."},409);
      await audit("renewal_election",id,"withdrawal_approved",before,data);return out({success:true,record:data});
    }
    const [{data:source},{data:opp}]=await Promise.all([
      admin.from("funding_commitments").select("*").eq("id",before.source_commitment_id).eq("funder_id",before.funder_id).maybeSingle(),
      admin.from("funding_opportunities").select("*").eq("id",before.target_opportunity_id).maybeSingle()
    ]);
    if(!source||!["matured","overdue","partially_settled"].includes(source.status))return out({error:"Source funding is no longer eligible for renewal."},409);
    const approvedSourceConfig=source.terms_snapshot?.configuration_snapshot||{};
    if(source.terms_snapshot?.configuration_snapshot&&approvedSourceConfig.terms?.renewal?.allowed!==true&&before.election_type!=="withdraw")return out({error:"Reinvestment is disabled by the signed funding terms."},409);
    const today=new Date().toISOString().slice(0,10);
    if(!opp||opp.status!=="open"||!opp.legal_gate_cleared_at||!opp.terms_approved_at||opp.opens_on&&opp.opens_on>today||opp.closes_on&&opp.closes_on<today)return out({error:"The selected new opportunity is no longer open and approved."},409);
    const amount=Number(before.requested_amount);
    if(!Number.isFinite(amount)||amount<=0||opp.currency_code!==source.currency_code||amount<Number(opp.minimum_commitment)||(opp.maximum_commitment!==null&&amount>Number(opp.maximum_commitment)))return out({error:"Renewal amount no longer matches the selected opportunity."},409);
    const {data:prior,error:priorError}=await admin.from("funding_commitments").select("principal_amount").eq("opportunity_id",opp.id).not("status","in",'("cancelled","rejected","interested")');
    if(priorError)throw priorError;
    const already=(prior||[]).reduce((n:number,x:any)=>n+Number(x.principal_amount),0);
    if(already+amount>Number(opp.target_amount))return out({error:"The new opportunity does not have enough remaining capacity."},409);
    const snap={opportunity_id:opp.id,reference_code:opp.reference_code,title:opp.title,funding_purpose:opp.funding_purpose,payment_instructions:opp.payment_instructions,principal_amount:amount,currency_code:opp.currency_code,return_type:opp.return_type,return_rate:Number(opp.proposed_return_rate),day_count_basis:opp.day_count_basis,term_days:Number(opp.term_days),tax_rate:opp.tax_rate,withholding_tax_rate:Number(opp.configuration_snapshot?.taxes?.withholding_tax_rate||0),other_deductions:opp.other_deductions,configuration_snapshot:opp.configuration_snapshot??{},early_settlement_allowed:opp.early_settlement_allowed,compounding_allowed:false,terms_version:opp.terms_version,legal_approval_reference:opp.legal_approval_reference,finance_approval_reference:opp.finance_approval_reference,renewed_from_commitment_id:source.id};
    const {data:created,error:createError}=await admin.from("funding_commitments").insert({opportunity_id:opp.id,funder_id:before.funder_id,principal_amount:amount,currency_code:opp.currency_code,agreed_return_rate:opp.proposed_return_rate,term_days:opp.term_days,return_type:opp.return_type,day_count_basis:opp.day_count_basis,tax_rate_snapshot:opp.tax_rate,deductions_snapshot:opp.other_deductions,terms_snapshot:snap,terms_version:opp.terms_version,early_settlement_allowed:opp.early_settlement_allowed,compounding_allowed:false,status:"agreement_pending",created_by:user.id,source_renewal_election_id:id,idempotency_key:"renewal-election-"+id}).select("*").single();
    if(createError)throw createError;
    const {data,error}=await admin.from("funding_renewal_elections").update({status:"approved",approved_by:user.id,approved_at:new Date().toISOString(),new_commitment_id:created.id,decision_reason:String(body.reason||"").slice(0,1000)||null,updated_at:new Date().toISOString()}).eq("id",id).eq("status","pending_review").select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Election changed while it was being approved. Review the new contract before retrying."},409);
    await audit("renewal_election",id,"approved_new_agreement_required",before,data);
    await audit("commitment",created.id,"renewal_contract_created",null,created);
    return out({success:true,record:data,new_commitment:created});
  }
  if(action==="reject_renewal_election"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id),reason=String(body.reason||"").trim().slice(0,1000);
    if(!reason)return out({error:"A reason is required when rejecting a maturity instruction."},400);
    const {data:before}=await admin.from("funding_renewal_elections").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="pending_review")return out({error:"Renewal election is not awaiting review."},409);
    if(before.created_by===user.id)return out({error:"The person who submitted the maturity instruction cannot reject it."},403);
    const {data,error}=await admin.from("funding_renewal_elections").update({status:"rejected",approved_by:user.id,approved_at:new Date().toISOString(),decision_reason:reason,updated_at:new Date().toISOString()}).eq("id",id).eq("status","pending_review").select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Election changed; refresh and retry."},409);
    await audit("renewal_election",id,"rejected",before,data);return out({success:true,record:data});
  }
  if(action==="complete_reinvestment"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id);
    const {data:election}=await admin.from("funding_renewal_elections").select("*").eq("id",id).maybeSingle();
    if(!election||election.status!=="approved"||!election.new_commitment_id)return out({error:"Approved reinvestment contract not found."},409);
    const {data:commit}=await admin.from("funding_commitments").select("*").eq("id",election.new_commitment_id).maybeSingle();
    if(!commit||!commit.signed_at||!commit.terms_locked_at)return out({error:"The new signed agreement must be verified before funds can roll over."},409);
    const {data,error}=await admin.rpc("complete_funding_reinvestment",{p_election_id:id,p_new_commitment_id:commit.id,p_actor:user.id});
    if(error)throw error;
    await audit("renewal_election",id,"reinvestment_processed",election,data);
    return out({success:true,record:data});
  }
  if(action==="dashboard"){
    if(!(await need("view")))return out({error:"Funding view permission required."},403);
    const names=Object.values(listTables);
    const results=await Promise.all(names.map(t=>admin.from(t).select("*",{count:"exact",head:true})));
    if(results.some(x=>x.error))throw new Error("Unable to load funding dashboard.");
    const [open,committed,received,settled]=await Promise.all([
      admin.from("funding_opportunities").select("id,target_amount,currency_code,status").in("status",["open","approved"]),
      admin.from("funding_commitments").select("id,principal_amount,currency_code,status,maturity_date").in("status",["committed","funds_pending","funded","matured"]),
      admin.from("funding_liability_ledger").select("entry_type,amount,currency_code"),
      admin.from("funding_settlements").select("id,principal_paid,return_paid,status,paid_on").eq("status","paid")
    ]);
    if(open.error||committed.error||received.error||settled.error)throw new Error("Unable to load funding summary.");
    return out({success:true,counts:Object.fromEntries(names.map((n,i)=>[n,results[i].count||0])),opportunities:open.data||[],commitments:committed.data||[],ledger:received.data||[],settlements:settled.data||[]});
  }
  if(action==="list"){
    if(!(await need("view")))return out({error:"Funding view permission required."},403);
    const table=listTables[String(body.resource||"")]; if(!table)return out({error:"Unknown funding resource."},400);
    const {data,error}=await admin.from(table).select("*").order("created_at",{ascending:false}).limit(500);
    if(error)throw error; return out({success:true,records:data||[]});
  }
  if(action==="create_party"){
    if(!(await need("create")))return out({error:"Funding create permission required."},403);
    const name=String(body.legal_name||"").trim(); if(name.length<2||name.length>180)return out({error:"Valid legal name required."},400);
    const investorId=body.investor_id?Number(body.investor_id):null;
    if(investorId&&!Number.isSafeInteger(investorId))return out({error:"Invalid linked investor."},400);
    const {data,error}=await admin.from("funding_parties").insert({legal_name:name,contact_name:String(body.contact_name||"").trim()||null,email:String(body.email||"").trim()||null,phone:String(body.phone||"").trim()||null,party_type:body.party_type==="company"?"company":"individual",investor_id:investorId,beneficial_ownership:Array.isArray(body.beneficial_ownership)?body.beneficial_ownership:[],payment_account:body.payment_account&&typeof body.payment_account==="object"?body.payment_account:null,consent_records:Array.isArray(body.consent_records)?body.consent_records:[],kyc_status:"not_started",status:"draft",notes:String(body.notes||"").slice(0,2000)||null}).select("*").single();
    if(error)throw error; await audit("party",data.id,"created",null,data); return out({success:true,record:data});
  }
  if(action==="update_party"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id),name=String(body.legal_name||"").trim();
    if(!Number.isSafeInteger(id)||name.length<2||name.length>180)return out({error:"A valid funder and legal name are required."},400);
    const {data:before,error:readError}=await admin.from("funding_parties").select("*").eq("id",id).maybeSingle();
    if(readError)throw readError;if(!before)return out({error:"Funder not found."},404);
    const investorId=body.investor_id?Number(body.investor_id):null;
    if(investorId&&!Number.isSafeInteger(investorId))return out({error:"Invalid linked equity investor."},400);
    if(investorId&&investorId!==before.investor_id){
      const {data:linked,error:linkError}=await admin.from("funding_parties").select("id").eq("investor_id",investorId).neq("id",id).maybeSingle();
      if(linkError)throw linkError;if(linked)return out({error:"That equity investor is already linked to another funder profile."},409);
    }
    const account=body.payment_account&&typeof body.payment_account==="object"?{
      bank_name:String(body.payment_account.bank_name||"").trim()||null,
      account_name:String(body.payment_account.account_name||"").trim()||null,
      account_number:String(body.payment_account.account_number||"").trim()||null
    }:before.payment_account;
    const patch={
      legal_name:name,party_type:body.party_type==="company"?"company":"individual",
      contact_name:String(body.contact_name||"").trim()||null,
      email:String(body.email||"").trim()||null,phone:String(body.phone||"").trim()||null,
      investor_id:investorId,
      beneficial_ownership:Array.isArray(body.beneficial_ownership)?body.beneficial_ownership:before.beneficial_ownership,
      payment_account:account,updated_at:new Date().toISOString()
    };
    const {data,error}=await admin.from("funding_parties").update(patch).eq("id",id).select("*").single();
    if(error)throw error;await audit("party",id,"details_updated",before,data);return out({success:true,record:data});
  }
  if(action==="set_party_status"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id),status=String(body.status||"");
    if(!Number.isSafeInteger(id)||!["active","suspended","closed"].includes(status))return out({error:"Valid funder and status required."},400);
    const {data:before}=await admin.from("funding_parties").select("*").eq("id",id).maybeSingle();
    if(!before)return out({error:"Funder not found."},404);
    if(status==="active"&&before.kyc_status!=="verified")return out({error:"KYC must be verified before activating a funder."},409);
    const reason=String(body.reason||"").trim().slice(0,1000)||null;
    const nextNotes=reason?[String(before.notes||""),`[${new Date().toISOString()}] ${status}: ${reason}`].filter(Boolean).join("\n").slice(0,4000):before.notes;
    const {data,error}=await admin.from("funding_parties").update({status,suspended_at:status==="suspended"?new Date().toISOString():null,rejection_reason:status==="closed"?reason:before.rejection_reason,notes:nextNotes,updated_at:new Date().toISOString()}).eq("id",id).select("*").single();
    if(error)throw error;await audit("party",id,"status_"+status,before,data);return out({success:true,record:data});
  }
  if(action==="list_equity_investors"){
    if(!(await need("view")))return out({error:"Funding view permission required."},403);
    const {data,error}=await admin.from("investors").select("id,name,investor_number,email,phone,status").is("deleted_at",null).order("name").limit(1000);
    if(error)throw error;return out({success:true,records:data||[]});
  }
  if(action==="investor_create_document_upload"){
    const {data:portal}=await admin.from("personal_portal_accounts").select("investor_id,funder_id,account_status").eq("user_id",user.id).maybeSingle();
    if(!portal||portal.account_status!=="active"||(!portal.investor_id&&!portal.funder_id))return out({error:"An active funder portal account is required."},403);
    let funderId=Number(portal.funder_id||0);
    if(!funderId&&portal.investor_id){
      const {data:investor}=await admin.from("investors").select("id,name,email,phone").eq("id",portal.investor_id).is("deleted_at",null).maybeSingle();
      if(!investor)return out({error:"Linked investor profile not found."},404);
      const {data:existing,error:existingError}=await admin.from("funding_parties").select("id").eq("investor_id",investor.id).maybeSingle();
      if(existingError)throw existingError;
      if(existing)funderId=Number(existing.id);
      else {const {data:created,error:createError}=await admin.from("funding_parties").insert({investor_id:investor.id,legal_name:investor.name,contact_name:investor.name,email:investor.email,phone:investor.phone,party_type:"individual",kyc_status:"not_started",status:"draft"}).select("id").single();if(createError)throw createError;funderId=Number(created.id);}
    }
    const filename=String(body.filename||"").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,120),mime=String(body.mime_type||""),size=Number(body.file_size_bytes);
    const type=String(body.document_type||"identity");
    if(!filename||!["application/pdf","image/jpeg","image/png"].includes(mime)||!Number.isSafeInteger(size)||size<1||size>10485760)return out({error:"Only PDF, JPG or PNG documents up to 10 MB are accepted."},400);
    if(!["identity","company_registration","beneficial_ownership","payment_account","consent","other"].includes(type))return out({error:"Choose a valid KYC document type."},400);
    const path=funderId+"/"+crypto.randomUUID()+"-"+filename;
    const {data:signed,error:signedError}=await admin.storage.from("funding-private").createSignedUploadUrl(path);
    if(signedError)throw signedError;
    const {data:doc,error:docError}=await admin.from("funding_documents").insert({funder_id:funderId,document_type:type,object_path:path,original_filename:filename,mime_type:mime,file_size_bytes:size,expiry_date:body.expiry_date||null,uploaded_by:user.id}).select("id,funder_id,document_type,original_filename,mime_type,file_size_bytes,expiry_date,review_status,uploaded_at").single();
    if(docError)throw docError;
    await audit("document",doc.id,"funder_uploaded_kyc_document",null,{...doc,object_path:"[private]"});
    return out({success:true,document:doc,signed_upload:signed,path});
  }
  if(action==="create_document_upload"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const funderId=Number(body.funder_id),filename=String(body.filename||"").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,120),mime=String(body.mime_type||"");
    const size=Number(body.file_size_bytes);
    if(!Number.isSafeInteger(funderId)||!filename||!["application/pdf","image/jpeg","image/png"].includes(mime)||!Number.isSafeInteger(size)||size<1||size>10485760)return out({error:"Only PDF, JPG or PNG documents up to 10 MB are accepted."},400);
    const path=funderId+"/"+crypto.randomUUID()+"-"+filename;
    const {data,error}=await admin.storage.from("funding-private").createSignedUploadUrl(path);
    if(error)throw error;
    const {data:doc,error:docError}=await admin.from("funding_documents").insert({funder_id:funderId,document_type:String(body.document_type||"identity").slice(0,60),object_path:path,original_filename:filename,mime_type:mime,file_size_bytes:size,expiry_date:body.expiry_date||null,uploaded_by:user.id}).select("*").single();
    if(docError)throw docError;
    await audit("document",doc.id,"upload_link_created",null,{...doc,object_path:"[private]"});
    return out({success:true,document:doc,signed_upload:data});
  }
  if(action==="review_document"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id),decision=String(body.decision||"");
    if(!Number.isSafeInteger(id)||!["accepted","rejected"].includes(decision))return out({error:"Valid document decision required."},400);
    const {data:before}=await admin.from("funding_documents").select("*").eq("id",id).maybeSingle();
    if(!before||before.review_status!=="pending")return out({error:"Document is not awaiting review."},409);
    if(before.uploaded_by===user.id)return out({error:"The document uploader cannot approve their own KYC evidence."},403);
    const {data,error}=await admin.from("funding_documents").update({review_status:decision,reviewed_by:user.id,reviewed_at:new Date().toISOString(),review_reason:String(body.reason||"").slice(0,1000)||null}).eq("id",id).select("*").single();
    if(error)throw error;await audit("document",id,"review_"+decision,{...before,object_path:"[private]"},{...data,object_path:"[private]"});return out({success:true,record:data});
  }
  if(action==="create_signed_document_url"){
    if(!(await need("view")))return out({error:"Funding view permission required."},403);
    const id=Number(body.id);const {data:doc}=await admin.from("funding_documents").select("*").eq("id",id).maybeSingle();
    if(!doc)return out({error:"Document not found."},404);
    const {data,error}=await admin.storage.from("funding-private").createSignedUrl(doc.object_path,300);
    if(error)throw error;return out({success:true,url:data.signedUrl,expires_in:300});
  }
  if(action==="set_kyc"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id),status=String(body.kyc_status||"");
    if(!Number.isSafeInteger(id)||!["pending","verified","rejected","expired"].includes(status))return out({error:"Valid funder and KYC status required."},400);
    const {data:before}=await admin.from("funding_parties").select("*").eq("id",id).maybeSingle(); if(!before)return out({error:"Funder not found."},404);
    if(status==="verified"){
      const {data:acceptedDocs,error:docsError}=await admin.from("funding_documents").select("document_type").eq("funder_id",id).eq("review_status","accepted");
      if(docsError)throw docsError;
      const types=new Set((acceptedDocs||[]).map((d:any)=>d.document_type));
      if(before.party_type==="company"&&(!types.has("company_registration")||!types.has("beneficial_ownership")))return out({error:"Accept the company registration and beneficial ownership documents before verifying corporate KYC."},409);
      if(before.party_type==="individual"&&!types.has("identity"))return out({error:"Accept an identity document before verifying individual KYC."},409);
    }
    const reason=String(body.reason||"").trim().slice(0,1000)||null;
    const {data,error}=await admin.from("funding_parties").update({kyc_status:status,kyc_reference:String(body.kyc_reference||"").trim()||before.kyc_reference,kyc_reviewed_by:user.id,kyc_reviewed_at:new Date().toISOString(),kyc_decision_reason:reason,rejection_reason:status==="rejected"?reason:null,status:status==="verified"?"active":status==="rejected"?"closed":before.status,updated_at:new Date().toISOString()}).eq("id",id).select("*").single();
    if(error)throw error; await audit("party",id,"kyc_"+status,before,data); return out({success:true,record:data});
  }
  if(action==="create_opportunity"){
    if(!(await need("create")))return out({error:"Funding create permission required."},403);
    const {data:fundingConfig,error:configReadError}=await admin.from("funding_configuration").select("configuration").eq("id",1).maybeSingle();if(configReadError)throw configReadError;
    const config=fundingConfig?.configuration||{},f=config.funding||{},interest=config.interest||{},taxConfig=config.taxes||{},dateConfig=config.dates||{},maturityConfig=config.maturity||{},termsConfig=config.terms||{};
    const durationUnitDays={days:1,weeks:7,months:30.4375};
    const term=body.term_days===undefined||body.term_days===null||body.term_days===""?Math.max(1,Math.round(Number(f.duration_value||120)*(durationUnitDays[f.duration_unit as keyof typeof durationUnitDays]||1))):Number(body.term_days);
    const periodDays={day:1,week:7,month:30.4375,entire_period:term}[interest.rate_period]||term;
    const configuredRate=Number(interest.rate||0);
    const configuredType=interest.calculation_method==="annualised_simple"?"annualised_simple":"fixed_total_period";
    const configuredEquivalentRate=configuredType==="annualised_simple"?(interest.rate_period==="entire_period"?configuredRate*365.25/term:configuredRate*365.25/periodDays):(interest.rate_period==="entire_period"?configuredRate:configuredRate*term/periodDays);
    const title=String(body.title||"").trim(),amount=Number(body.target_amount??f.target_amount),ref=String(body.reference_code||"").trim();
    if(title.length<3||title.length>180||!ref||ref.length>60||!Number.isFinite(amount)||amount<=0)return out({error:"Valid title, unique reference and positive target amount required."},400);
    const rate=body.proposed_return_rate===""||body.proposed_return_rate===undefined?(configuredRate>0?configuredEquivalentRate:null):Number(body.proposed_return_rate);
    const min=body.minimum_commitment===undefined||body.minimum_commitment===""?Number(f.minimum_contribution||1):Number(body.minimum_commitment);
    const max=body.maximum_commitment===""||body.maximum_commitment===undefined?(f.maximum_contribution===null?null:Number(f.maximum_contribution)):Number(body.maximum_commitment);
    const tax=body.tax_rate===""||body.tax_rate===undefined?Number(taxConfig.tax_rate||0):Number(body.tax_rate);
    if(!Number.isInteger(term)||term<1||term>3650||!Number.isFinite(min)||min<=0||amount<min||(max!==null&&(!Number.isFinite(max)||max<min||amount>max))||(rate!==null&&(!Number.isFinite(rate)||rate<0))||(tax!==null&&(!Number.isFinite(tax)||tax<0||tax>100)))return out({error:"Check tenure, commitment limits, return rate and tax rate."},400);
    const {data,error}=await admin.from("funding_opportunities").insert({configuration_snapshot:config,reference_code:ref,title,description:String(body.description||"").slice(0,4000)||null,funding_purpose:String(body.funding_purpose||"").slice(0,2000)||null,payment_instructions:String(body.payment_instructions||"").slice(0,2000)||null,project_id:body.project_id?Number(body.project_id):null,target_amount:amount,currency_code:String(body.currency_code||f.currency||"KES").toUpperCase(),minimum_commitment:min,maximum_commitment:max,proposed_return_rate:rate,return_type:body.return_type==="annualised_simple"||(!body.return_type&&configuredType==="annualised_simple")?"annualised_simple":"fixed_total_period",day_count_basis:["actual_360","30_360"].includes(body.day_count_basis)?body.day_count_basis:(maturityConfig.day_count_method||"actual_365"),term_days:term,opens_on:body.opens_on||dateConfig.start_date||null,closes_on:body.closes_on||dateConfig.closing_date||null,eligibility:body.eligibility&&typeof body.eligibility==="object"?body.eligibility:(termsConfig.eligibility||{}),required_documents:Array.isArray(body.required_documents)?body.required_documents:[],other_deductions:Array.isArray(body.other_deductions)?body.other_deductions:(Array.isArray(taxConfig.other_charges)?taxConfig.other_charges:[]),tax_rate:tax,tax_approval_reference:String(body.tax_approval_reference||"").trim()||null,management_approval_reference:String(body.management_approval_reference||"").trim()||null,terms_approval_reference:String(body.terms_approval_reference||"").trim()||null,early_settlement_allowed:body.early_settlement_allowed===true,compounding_allowed:false,status:"draft",created_by:user.id}).select("*").single();
    if(error)throw error; await audit("opportunity",data.id,"created",null,data); return out({success:true,record:data});
  }
  if(action==="update_opportunity_terms"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id);if(!Number.isSafeInteger(id))return out({error:"A valid opportunity is required."},400);
    const {data:before,error:readError}=await admin.from("funding_opportunities").select("*").eq("id",id).maybeSingle();if(readError)throw readError;if(!before)return out({error:"Opportunity not found."},404);
    if(before.status!=="draft")return out({error:"Only draft opportunities can be edited directly. Submitted or approved terms require a formal amendment and fresh approvals."},409);
    const amount=Number(body.target_amount),term=Number(body.term_days),rate=body.proposed_return_rate===""||body.proposed_return_rate===null?null:Number(body.proposed_return_rate),min=Number(body.minimum_commitment||1),max=body.maximum_commitment===""||body.maximum_commitment===null?null:Number(body.maximum_commitment),tax=body.tax_rate===""||body.tax_rate===null?null:Number(body.tax_rate);
    if(!Number.isFinite(amount)||amount<=0||!Number.isInteger(term)||term<1||term>3650||!Number.isFinite(min)||min<=0||(max!==null&&(!Number.isFinite(max)||max<min))||(rate!==null&&(!Number.isFinite(rate)||rate<0))||(tax!==null&&(!Number.isFinite(tax)||tax<0||tax>100)))return out({error:"Check target amount, commitment limits, period, rate and tax percentage."},400);
    const patch={title:String(body.title||"").trim().slice(0,180),description:String(body.description||"").slice(0,4000)||null,funding_purpose:String(body.funding_purpose||"").slice(0,2000)||null,payment_instructions:String(body.payment_instructions||"").slice(0,2000)||null,target_amount:amount,minimum_commitment:min,maximum_commitment:max,proposed_return_rate:rate,return_type:body.return_type==="annualised_simple"?"annualised_simple":"fixed_total_period",day_count_basis:["actual_360","30_360"].includes(body.day_count_basis)?body.day_count_basis:"actual_365",term_days:term,tax_rate:tax,tax_approval_reference:String(body.tax_approval_reference||"").trim()||null,management_approval_reference:String(body.management_approval_reference||"").trim()||null,terms_approval_reference:String(body.terms_approval_reference||"").trim()||null,other_deductions:Array.isArray(body.other_deductions)?body.other_deductions:[],early_settlement_allowed:body.early_settlement_allowed===true,opens_on:body.opens_on||null,closes_on:body.closes_on||null,terms_version:Number(before.terms_version||1)+1,updated_at:new Date().toISOString()};
    if(patch.title.length<3)return out({error:"Enter an opportunity title."},400);
    const {data,error}=await admin.from("funding_opportunities").update(patch).eq("id",id).eq("status","draft").select("*").single();if(error)throw error;await audit("opportunity",id,"draft_terms_updated",before,data);return out({success:true,record:data});
  }
  if(action==="submit_opportunity"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id); const {data:before}=await admin.from("funding_opportunities").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="draft")return out({error:"Only draft opportunities can be submitted."},409);
    const {data,error}=await admin.from("funding_opportunities").update({status:"pending_approval",updated_at:new Date().toISOString()}).eq("id",id).select("*").single();
    if(error)throw error; await audit("opportunity",id,"submitted_for_approval",before,data); return out({success:true,record:data});
  }
  if(action==="approve_legal"||action==="approve_finance"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id),reference=String(body.approval_reference||"").trim();
    if(!Number.isSafeInteger(id)||!reference||reference.length>180)return out({error:"Opportunity and approval reference are required."},400);
    const {data:before}=await admin.from("funding_opportunities").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="pending_approval")return out({error:"Opportunity is not awaiting approval."},409);
    const legal=action==="approve_legal";
    const actorField=legal?"legal_approved_by":"finance_approved_by";
    const refField=legal?"legal_approval_reference":"finance_approval_reference";
    const atField=legal?"legal_approved_at":"finance_approved_at";
    if(before[actorField])return out({error:"This approval has already been recorded."},409);
    const otherActor=legal?before.finance_approved_by:before.legal_approved_by;
    if(otherActor===user.id)return out({error:"Legal and finance approvals must be completed by different authorised users."},409);
    if(!legal&&(!before.terms_approval_reference||!before.management_approval_reference))return out({error:"Management and terms approval references are required before finance approval."},409);
    if(!legal&&Number(before.term_days)!==120&&(!before.tax_approval_reference||!before.management_approval_reference))return out({error:"Non-standard tenure requires management and tax approval references."},409);
    if(!legal&&(before.tax_rate!==null||(Array.isArray(before.other_deductions)&&before.other_deductions.length>0))&&!before.tax_approval_reference)return out({error:"A tax approval reference is required for configured deductions."},409);
    const now=new Date().toISOString();
    const patch:any={[actorField]:user.id,[refField]:reference,[atField]:now,updated_at:now};
    if(legal){patch.legal_gate_cleared_at=now;patch.legal_gate_cleared_by=user.id;}
    else{patch.terms_approved_at=now;patch.terms_approved_by=user.id;}
    const {data:updated,error}=await admin.from("funding_opportunities").update(patch).eq("id",id).eq("status","pending_approval").is(actorField,null).select("*").maybeSingle();
    if(error)throw error;if(!updated)return out({error:"Approval changed concurrently; refresh and retry."},409);
    let result=updated;
    if(updated.legal_approved_by&&updated.finance_approved_by&&updated.legal_approved_by!==updated.finance_approved_by){
      const {data:approved,error:approveError}=await admin.from("funding_opportunities").update({status:"approved",approved_by:user.id,approved_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",id).eq("status","pending_approval").not("legal_approved_by","is",null).not("finance_approved_by","is",null).select("*").maybeSingle();
      if(approveError)throw approveError;if(approved)result=approved;
    }
    await audit("opportunity",id,legal?"legal_approval_recorded":"finance_approval_recorded",before,result);
    return out({success:true,record:result});
  }
  if(action==="approve_opportunity")return out({error:"Use separate approve_legal and approve_finance actions. Different authorised users are required."},400);
  if(["open_opportunity","pause_opportunity","close_opportunity","cancel_opportunity"].includes(action)){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id);const {data:before}=await admin.from("funding_opportunities").select("*").eq("id",id).maybeSingle();
    if(!before)return out({error:"Opportunity not found."},404);
    if(action==="open_opportunity"&&!["approved","paused"].includes(before.status))return out({error:"Only approved or paused opportunities can be opened."},409);
    if(action==="pause_opportunity"&&before.status!=="open")return out({error:"Only an open opportunity can be paused."},409);
    if(action==="close_opportunity"&&!["open","paused","approved"].includes(before.status))return out({error:"Only approved, open or paused opportunities can be closed."},409);
    if(action==="cancel_opportunity"){
      if(!["draft","pending_approval","approved","paused","open"].includes(before.status))return out({error:"This opportunity cannot be cancelled from its current status."},409);
      const {data:existing}=await admin.from("funding_commitments").select("id").eq("opportunity_id",id).not("status","in",'("cancelled","rejected","interested")').limit(1);
      if(existing?.length)return out({error:"An opportunity with submitted commitments cannot be cancelled. Close it and resolve existing contracts."},409);
    }
    if(action==="open_opportunity"&&(!before.legal_gate_cleared_at||!before.terms_approved_at||before.proposed_return_rate===null||!before.term_days||!before.terms_approval_reference||!before.management_approval_reference))return out({error:"Legal gate, approved terms, rate and management approval must be recorded before publication."},409);
    if(action==="open_opportunity"&&Number(before.term_days)!==120&&(!before.tax_approval_reference||!before.management_approval_reference))return out({error:"Optional tenure requires management and tax approval."},409);
    if(action==="open_opportunity"&&(before.tax_rate!==null||(Array.isArray(before.other_deductions)&&before.other_deductions.length>0))&&!before.tax_approval_reference)return out({error:"Tax/deduction settings are not approved."},409);
    const status=action==="open_opportunity"?"open":action==="pause_opportunity"?"paused":action==="close_opportunity"?"closed":"cancelled";
    const {data,error}=await admin.from("funding_opportunities").update({status,updated_at:new Date().toISOString()}).eq("id",id).select("*").single();
    if(error)throw error;await audit("opportunity",id,status,before,data);return out({success:true,record:data});
  }
  if(action==="create_commitment"){
    if(!(await need("create")))return out({error:"Funding create permission required."},403);
    const opportunity=Number(body.opportunity_id),funder=Number(body.funder_id),principal=Number(body.principal_amount);
    const [{data:opp},{data:party}]=await Promise.all([admin.from("funding_opportunities").select("*").eq("id",opportunity).maybeSingle(),admin.from("funding_parties").select("*").eq("id",funder).maybeSingle()]);
    const rate=Number(opp?.proposed_return_rate),days=Number(opp?.term_days);
    if(!opp||opp.status!=="open")return out({error:"Only open approved opportunities accept commitments."},409);
    if(!party||party.kyc_status!=="verified"||party.status!=="active")return out({error:"Funder must be active with verified KYC."},409);
    if(!Number.isFinite(principal)||principal<=0||principal<Number(opp.minimum_commitment)|| (opp.maximum_commitment!==null&&principal>Number(opp.maximum_commitment)))return out({error:"Commitment amount is outside the approved minimum/maximum."},400);
    if(rate!==Number(opp.proposed_return_rate)||days!==Number(opp.term_days))return out({error:"Rate and tenure must match the approved opportunity terms."},409);
    if(!opp.legal_gate_cleared_at||!opp.terms_approved_at||!opp.legal_approval_reference||!opp.finance_approval_reference)return out({error:"The legal and commercial approval gates are not cleared."},409);
    const {data:prior}=await admin.from("funding_commitments").select("principal_amount").eq("opportunity_id",opportunity).not("status","in",'("cancelled","rejected","interested")');
    const already=(prior||[]).reduce((s,x)=>s+Number(x.principal_amount),0);
    if(already+principal>Number(opp.target_amount))return out({error:"Total commitments cannot exceed the opportunity target amount."},400);
    const termsSnapshot={opportunity_id:opp.id,reference_code:opp.reference_code,title:opp.title,funding_purpose:opp.funding_purpose,payment_instructions:opp.payment_instructions,principal_amount:principal,currency_code:opp.currency_code,return_type:opp.return_type,return_rate:rate,day_count_basis:opp.day_count_basis,term_days:days,tax_rate:opp.tax_rate,withholding_tax_rate:Number(opp.configuration_snapshot?.taxes?.withholding_tax_rate||0),other_deductions:opp.other_deductions,configuration_snapshot:opp.configuration_snapshot??{},early_settlement_allowed:opp.early_settlement_allowed,compounding_allowed:false,terms_version:opp.terms_version,legal_approval_reference:opp.legal_approval_reference,finance_approval_reference:opp.finance_approval_reference};
    const {data,error}=await admin.from("funding_commitments").insert({opportunity_id:opportunity,funder_id:funder,principal_amount:principal,currency_code:opp.currency_code,agreed_return_rate:rate,term_days:days,return_type:opp.return_type,day_count_basis:opp.day_count_basis,tax_rate_snapshot:opp.tax_rate,deductions_snapshot:opp.other_deductions,terms_snapshot:termsSnapshot,terms_version:opp.terms_version,early_settlement_allowed:opp.early_settlement_allowed,compounding_allowed:false,status:"agreement_pending",created_by:user.id}).select("*").single();
    if(error)throw error;await audit("commitment",data.id,"created",null,data);return out({success:true,record:data});
  }
  if(action==="update_commitment_terms"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id);if(!Number.isSafeInteger(id))return out({error:"Choose a valid commitment."},400);
    const {data:before,error:readError}=await admin.from("funding_commitments").select("*,funding_opportunities(*)").eq("id",id).maybeSingle();if(readError)throw readError;if(!before)return out({error:"Commitment not found."},404);
    if(!["agreement_pending","pending_agreement","commitment_submitted"].includes(before.status)||before.terms_locked_at||before.agreement_document_path||before.signed_at)return out({error:"This contract is already signed or locked. Use a formal contract amendment; do not overwrite signed terms."},409);
    const principal=Number(body.principal_amount),rate=Number(body.agreed_return_rate),days=Number(body.term_days),tax=body.tax_rate_snapshot===""||body.tax_rate_snapshot===null?null:Number(body.tax_rate_snapshot),min=Number(before.funding_opportunities?.minimum_commitment||0),max=before.funding_opportunities?.maximum_commitment===null?null:Number(before.funding_opportunities?.maximum_commitment);
    if(!Number.isFinite(principal)||principal<=0||principal<min||(max!==null&&principal>max)||!Number.isFinite(rate)||rate<0||!Number.isInteger(days)||days<1||days>3650||(tax!==null&&(!Number.isFinite(tax)||tax<0||tax>100)))return out({error:"Check principal, interest rate, period and tax percentage."},400);
    const {data:prior,error:priorError}=await admin.from("funding_commitments").select("principal_amount").eq("opportunity_id",before.opportunity_id).neq("id",id).not("status","in",'("cancelled","rejected","interested")');if(priorError)throw priorError;
    const already=(prior||[]).reduce((n,x)=>n+Number(x.principal_amount||0),0);if(already+principal>Number(before.funding_opportunities?.target_amount||0))return out({error:"This amount would exceed the approved opportunity capacity."},409);
    const type=body.return_type==="annualised_simple"?"annualised_simple":"fixed_total_period",basis=["actual_360","30_360"].includes(body.day_count_basis)?body.day_count_basis:"actual_365",deductions=Array.isArray(body.deductions_snapshot)?body.deductions_snapshot:[],snapshot={...(before.terms_snapshot||{}),principal_amount:principal,return_rate:rate,term_days:days,return_type:type,day_count_basis:basis,tax_rate:tax,other_deductions:deductions,terms_version:Number(before.terms_version||1)+1};
    const {data,error}=await admin.from("funding_commitments").update({principal_amount:principal,agreed_return_rate:rate,term_days:days,return_type:type,day_count_basis:basis,tax_rate_snapshot:tax,deductions_snapshot:deductions,terms_snapshot:snapshot,terms_version:snapshot.terms_version,updated_at:new Date().toISOString()}).eq("id",id).select("*").single();if(error)throw error;
    await audit("commitment",id,"pre_agreement_terms_updated",before,data);return out({success:true,record:data});
  }
  if(action==="create_agreement_upload"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.commitment_id),filename=String(body.filename||"").replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,120),mime=String(body.mime_type||""),size=Number(body.file_size_bytes);
    const {data:commit}=await admin.from("funding_commitments").select("id,status").eq("id",id).maybeSingle();
    if(!commit||!["commitment_submitted","agreement_pending","pending_agreement"].includes(commit.status))return out({error:"Commitment is not awaiting a signed agreement."},409);
    if(!filename||mime!=="application/pdf"||!Number.isSafeInteger(size)||size<1||size>10485760)return out({error:"Upload a signed PDF agreement up to 10 MB."},400);
    const path="agreements/"+id+"/"+crypto.randomUUID()+"-"+filename;
    const {data,error}=await admin.storage.from("funding-private").createSignedUploadUrl(path);
    if(error)throw error;return out({success:true,path,signed_upload:data});
  }
  if(action==="sign_commitment"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id),agreement=String(body.agreement_reference||"").trim(),signed=String(body.signed_at||"").trim(),documentPath=String(body.agreement_document_path||"").trim();
    if(!Number.isSafeInteger(id)||agreement.length<2||agreement.length>180||!signed||!documentPath.startsWith("agreements/"+id+"/"))return out({error:"Commitment, signed PDF, agreement reference and signed date are required."},400);
    const signedDate=new Date(signed);
    if(Number.isNaN(signedDate.getTime())||signedDate.getTime()>Date.now()+86400000)return out({error:"Valid signed date is required."},400);
    const {data:before}=await admin.from("funding_commitments").select("*").eq("id",id).maybeSingle();
    if(!before||!["pending_agreement","agreement_pending","commitment_submitted"].includes(before.status))return out({error:"Only submitted commitments awaiting a signed agreement can be activated for payment."},409);
    if(before.created_by===user.id)return out({error:"The commitment creator cannot verify its signed agreement."},403);
    const {data:storedFiles,error:fileError}=await admin.storage.from("funding-private").list("agreements/"+id,{search:documentPath.split("/").pop()});
    if(fileError)throw fileError;
    if(!(storedFiles||[]).some((file:any)=>file.name===documentPath.split("/").pop()))return out({error:"Signed agreement PDF was not found in private storage."},404);
    const {data:existingVersions,error:versionError}=await admin.from("funding_agreements").select("version").eq("commitment_id",id).order("version",{ascending:false}).limit(1);
    if(versionError)throw versionError;
    const version=Number(existingVersions?.[0]?.version||0)+1;
    const schedule=computeFundingSchedule(signedDate.toISOString(),before.terms_snapshot||{},Number(before.term_days));
    const lockedTerms={...(before.terms_snapshot||{}),start_date:schedule.start_date,maturity_date:schedule.maturity_date,accrual_days:schedule.accrual_days,day_count_basis:schedule.day_count_basis,maturity_rules:schedule};
    const {error:agreementError}=await admin.from("funding_agreements").insert({commitment_id:id,version,terms_snapshot:lockedTerms,document_path:documentPath,signed_by_name:String(body.signed_by_name||"").slice(0,180)||null,signed_by_identity:String(body.signed_by_identity||"").slice(0,120)||null,signed_at:signedDate.toISOString(),verified_by:user.id,verified_at:new Date().toISOString(),created_by:user.id,is_immutable:true});
    if(agreementError)throw agreementError;
    const maturity=schedule.maturity_date;
    const {data,error}=await admin.from("funding_commitments").update({terms_snapshot:lockedTerms,status:"payment_pending",agreement_reference:agreement,agreement_document_path:documentPath,signed_at:signedDate.toISOString(),terms_locked_at:new Date().toISOString(),accepted_at:new Date().toISOString(),maturity_date:maturity,updated_at:new Date().toISOString()}).eq("id",id).in("status",["pending_agreement","agreement_pending","commitment_submitted"]).select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Commitment changed concurrently; refresh and retry."},409);
    await audit("commitment",id,"agreement_signed_terms_locked",before,data);return out({success:true,record:data});
  }
  if(action==="record_receipt"){
    if(!(await need("create")))return out({error:"Funding create permission required."},403);
    const cid=Number(body.commitment_id),amount=Number(body.amount),externalReference=String(body.external_reference||"").trim(),idempotencyKey=String(body.idempotency_key||"").trim()||crypto.randomUUID();
    if(!cid||!Number.isFinite(amount)||amount<=0||!externalReference||externalReference.length>160||idempotencyKey.length>120)return out({error:"Commitment, positive amount, unique external payment reference and valid idempotency key are required."},400);
    const {data:commit}=await admin.from("funding_commitments").select("*").eq("id",cid).maybeSingle();
    if(!commit||!["committed","payment_pending","payment_received","payment_verified","funds_pending","funded","active_funding"].includes(commit.status))return out({error:"A signed commitment is required before recording funds."},409);
    const {data:existingReceipts}=await admin.from("funding_receipts").select("amount").eq("commitment_id",cid).neq("verification_status","rejected");
    const receivedSoFar=(existingReceipts||[]).reduce((s,x)=>s+Number(x.amount),0);
    if(receivedSoFar+amount>Number(commit.principal_amount))return out({error:"Receipts cannot exceed the signed commitment principal."},409);
    const {data:receipt,error}=await admin.from("funding_receipts").insert({commitment_id:cid,amount,currency_code:commit.currency_code,received_on:body.received_on||new Date().toISOString().slice(0,10),payment_method:String(body.payment_method||"").slice(0,80)||null,external_reference:externalReference,idempotency_key:idempotencyKey,notes:String(body.notes||"").slice(0,1000)||null,verification_status:"pending",created_by:user.id}).select("*").single();
    if(error)throw error;
    await admin.from("funding_commitments").update({status:"payment_received",updated_at:new Date().toISOString()}).eq("id",cid).in("status",["payment_pending","committed","funds_pending","payment_received"]);
    await audit("receipt",receipt.id,"recorded_pending_verification",null,receipt);return out({success:true,record:receipt});
  }
  if(action==="verify_receipt"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id);const {data:before}=await admin.from("funding_receipts").select("*").eq("id",id).maybeSingle();
    if(!before||before.verification_status!=="pending")return out({error:"Receipt is not pending verification."},409);
    if(before.created_by===user.id)return out({error:"The receipt recorder cannot verify their own receipt."},403);
    if(body.decision==="reject"){
      const {data,error}=await admin.from("funding_receipts").update({verification_status:"rejected",verified_by:user.id,verified_at:new Date().toISOString()}).eq("id",id).select("*").single();
      if(error)throw error;await audit("receipt",id,"rejected",before,data);return out({success:true,record:data});
    }
    const {data:duplicate}=await admin.from("funding_liability_ledger").select("id").eq("receipt_id",id).maybeSingle();
    if(duplicate)return out({error:"Receipt already posted to the liability ledger."},409);
    const {data:receipt,error}=await admin.from("funding_receipts").update({verification_status:"verified",verified_by:user.id,verified_at:new Date().toISOString()}).eq("id",id).eq("verification_status","pending").select("*").maybeSingle();
    if(error)throw error;if(!receipt)return out({error:"Receipt changed; refresh and retry."},409);
    const {error:ledgerError}=await admin.from("funding_liability_ledger").insert({commitment_id:receipt.commitment_id,receipt_id:id,entry_type:"principal_received",amount:receipt.amount,currency_code:receipt.currency_code,effective_date:receipt.received_on,reference:receipt.external_reference,created_by:user.id});
    if(ledgerError)throw ledgerError;
    const {data:commit}=await admin.from("funding_commitments").select("*").eq("id",receipt.commitment_id).single();
    await admin.from("funding_commitments").update({status:"payment_verified",updated_at:new Date().toISOString()}).eq("id",receipt.commitment_id);
    await audit("receipt",id,"verified_and_posted",before,receipt);return out({success:true,record:receipt,commitment:commit});
  }
  if(action==="activate_funding"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id);
    const {data:commit}=await admin.from("funding_commitments").select("*").eq("id",id).maybeSingle();
    if(!commit||commit.status!=="payment_verified")return out({error:"Commitment must have verified receipts before activation."},409);
    if(!commit.agreement_reference||!commit.signed_at||!commit.terms_locked_at)return out({error:"A verified signed agreement is required before activation."},409);
    const {data:ledger,error}=await admin.from("funding_liability_ledger").select("amount").eq("commitment_id",id).eq("entry_type","principal_received");
    if(error)throw error;
    const verifiedPrincipal=(ledger||[]).reduce((sum:number,row:any)=>sum+Number(row.amount),0);
    if(verifiedPrincipal+0.01<Number(commit.principal_amount))return out({error:"Verified receipts do not yet cover the full committed principal."},409);
    const {data:verifiedReceipts,error:verifiedError}=await admin.from("funding_receipts").select("verified_by").eq("commitment_id",id).eq("verification_status","verified");
    if(verifiedError)throw verifiedError;
    if((verifiedReceipts||[]).some((row:any)=>row.verified_by===user.id))return out({error:"The receipt verifier cannot also activate the funding. A second authorised approver is required."},403);
    const {data,error:updateError}=await admin.from("funding_commitments").update({status:"active_funding",updated_at:new Date().toISOString()}).eq("id",id).eq("status","payment_verified").select("*").maybeSingle();
    if(updateError)throw updateError;if(!data)return out({error:"Commitment changed; refresh and retry."},409);
    await audit("commitment",id,"activated_after_verified_funds_and_agreement",commit,data);
    return out({success:true,record:data});
  }
  if(action==="process_maturities"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const today=new Date().toISOString().slice(0,10);
    const {data:due,error}=await admin.from("funding_commitments").select("*").in("status",["funded","active_funding"]).lte("maturity_date",today).limit(200);
    if(error)throw error;
    const processed=[];
    for(const commitment of due||[]){
      const {data:changed,error:updateError}=await admin.from("funding_commitments").update({status:"matured",updated_at:new Date().toISOString()}).eq("id",commitment.id).in("status",["funded","active_funding"]).select("*").maybeSingle();
      if(updateError)throw updateError;
      if(changed) { await audit("commitment",commitment.id,"matured",commitment,changed); processed.push(changed); }
    }
    return out({success:true,processed:processed.length,commitments:processed});
  }
  if(action==="allocate_project"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const cid=Number(body.commitment_id),pid=Number(body.project_id),amount=Number(body.allocated_amount);
    if(!cid||!pid||!Number.isFinite(amount)||amount<=0)return out({error:"Commitment, project and positive allocation required."},400);
    const {data:commit}=await admin.from("funding_commitments").select("*").eq("id",cid).maybeSingle();
    if(!commit||!["funded","active_funding","matured","overdue"].includes(commit.status))return out({error:"Only funded commitments can be allocated."},409);
    const {data:received}=await admin.from("funding_liability_ledger").select("amount").eq("commitment_id",cid).eq("entry_type","principal_received");
    const {data:allocated}=await admin.from("funding_project_allocations").select("allocated_amount").eq("commitment_id",cid);
    const total=(received||[]).reduce((s,x)=>s+Number(x.amount),0),used=(allocated||[]).reduce((s,x)=>s+Number(x.allocated_amount),0);
    if(used+amount>total)return out({error:"Allocation exceeds verified funding received."},409);
    const {data,error}=await admin.from("funding_project_allocations").insert({commitment_id:cid,project_id:pid,allocated_amount:amount,notes:String(body.notes||"").slice(0,1000)||null,created_by:user.id}).select("*").single();
    if(error)throw error;await audit("allocation",data.id,"created",null,data);return out({success:true,record:data});
  }
  if(action==="create_settlement"){
    if(!(await need("create")))return out({error:"Funding create permission required."},403);
    const cid=Number(body.commitment_id),principal=Number(body.principal_paid),ret=Number(body.return_paid);
    if(!cid||!Number.isFinite(principal)||principal<0||!Number.isFinite(ret)||ret<0||principal+ret<=0)return out({error:"Valid principal and return amounts required."},400);
    const {data:commit}=await admin.from("funding_commitments").select("*").eq("id",cid).maybeSingle();
    if(!commit||!["active_funding","funded","matured","overdue","partially_settled"].includes(commit.status))return out({error:"Only active or matured funding commitments can be settled."},409);
    const {data:ledger}=await admin.from("funding_liability_ledger").select("entry_type,amount").eq("commitment_id",cid);
    const received=(ledger||[]).filter(x=>x.entry_type==="principal_received").reduce((s,x)=>s+Number(x.amount),0);
    const principalPaid=(ledger||[]).filter(x=>x.entry_type==="principal_repaid").reduce((s,x)=>s+Number(x.amount),0);
    const returnPaid=(ledger||[]).filter(x=>x.entry_type==="return_paid").reduce((s,x)=>s+Number(x.amount),0);
    const outstandingPrincipal=Math.max(0,received-principalPaid);
    if(principal>outstandingPrincipal+0.01)return out({error:"Principal repayment exceeds outstanding principal."},409);
    const returnBreakdown=await calculateFundingReturn(commit);
    const gross=Number(returnBreakdown.gross_return||0);
    const outstandingReturn=Math.max(0,Number(returnBreakdown.net_return||0)-returnPaid);
    if(ret>outstandingReturn+0.01)return out({error:"Return payment exceeds the remaining contractual return."},409);
    const partial=principal+0.01<outstandingPrincipal||ret+0.01<outstandingReturn;
    if(partial&&!commit.early_settlement_allowed)return out({error:"Partial settlement is not permitted by this signed agreement."},409);
    const {data,error}=await admin.from("funding_settlements").insert({commitment_id:cid,principal_paid:principal,return_paid:ret,status:"pending_approval",created_by:user.id}).select("*").single();
    if(error)throw error;await audit("settlement",data.id,"submitted_for_approval",null,data);return out({success:true,record:data});
  }
  if(action==="approve_settlement"){
    if(!(await need("approve")))return out({error:"Funding approval permission required."},403);
    const id=Number(body.id);const {data:before}=await admin.from("funding_settlements").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="pending_approval")return out({error:"Settlement is not awaiting approval."},409);
    if(before.created_by===user.id)return out({error:"The person who created a settlement cannot approve it."},403);
    const {data,error}=await admin.from("funding_settlements").update({status:"approved",approved_by:user.id,approved_at:new Date().toISOString()}).eq("id",id).eq("status","pending_approval").select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Settlement changed; refresh and retry."},409);
    await audit("settlement",id,"approved",before,data);return out({success:true,record:data});
  }
  if(action==="mark_settlement_failed"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id),reason=String(body.failure_reason||"").trim().slice(0,1000);
    if(!reason)return out({error:"Record why the payout failed."},400);
    const {data:before}=await admin.from("funding_settlements").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="approved")return out({error:"Only an approved payout can be marked failed."},409);
    if(before.approved_by===user.id)return out({error:"The settlement approver cannot record payout failure."},403);
    const {data,error}=await admin.from("funding_settlements").update({status:"failed",failure_reason:reason,updated_at:new Date().toISOString()}).eq("id",id).eq("status","approved").select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Settlement changed; refresh and retry."},409);
    await audit("settlement",id,"payout_failed_outstanding_retained",before,data);return out({success:true,record:data});
  }
  if(action==="retry_settlement"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id);
    const {data:before}=await admin.from("funding_settlements").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="failed")return out({error:"Only failed payouts can be resubmitted."},409);
    const {data,error}=await admin.from("funding_settlements").update({status:"pending_approval",approved_by:null,approved_at:null,requested_by:user.id,updated_at:new Date().toISOString()}).eq("id",id).eq("status","failed").select("*").maybeSingle();
    if(error)throw error;if(!data)return out({error:"Settlement changed; refresh and retry."},409);
    await audit("settlement",id,"failed_payout_resubmitted_for_approval",before,data);return out({success:true,record:data});
  }
  if(action==="mark_settlement_paid"){
    if(!(await need("edit")))return out({error:"Funding edit permission required."},403);
    const id=Number(body.id),ref=String(body.payment_reference||"").trim(),paidOn=String(body.paid_on||new Date().toISOString().slice(0,10));
    if(!ref)return out({error:"Payment reference is required."},400);
    const {data:before}=await admin.from("funding_settlements").select("*").eq("id",id).maybeSingle();
    if(!before||before.status!=="approved")return out({error:"Only approved settlements can be marked paid."},409);
    if(before.approved_by===user.id)return out({error:"The settlement approver cannot record the payment. A second authorised user is required."},403);
    const {data:paid,error}=await admin.from("funding_settlements").update({status:"paid",payment_reference:ref,paid_on:paidOn}).eq("id",id).eq("status","approved").select("*").maybeSingle();
    if(error)throw error;if(!paid)return out({error:"Settlement changed; refresh and retry."},409);
    const {data:existing}=await admin.from("funding_liability_ledger").select("id").eq("settlement_id",id).maybeSingle();
    if(existing)return out({error:"Settlement ledger entries already exist; contact an administrator."},409);
    const entries=[];if(Number(paid.principal_paid)>0)entries.push({commitment_id:paid.commitment_id,settlement_id:id,entry_type:"principal_repaid",amount:paid.principal_paid,effective_date:paidOn,reference:ref,created_by:user.id});
    if(Number(paid.return_paid)>0)entries.push({commitment_id:paid.commitment_id,settlement_id:id,entry_type:"return_paid",amount:paid.return_paid,effective_date:paidOn,reference:ref,created_by:user.id});
    if(entries.length){const {error:le}=await admin.from("funding_liability_ledger").insert(entries);if(le)throw le;}
    const {data:allLedger}=await admin.from("funding_liability_ledger").select("entry_type,amount").eq("commitment_id",paid.commitment_id);
    const receivedPrincipal=(allLedger||[]).filter((x:any)=>x.entry_type==="principal_received").reduce((n:number,x:any)=>n+Number(x.amount),0);
    const repaidPrincipal=(allLedger||[]).filter((x:any)=>x.entry_type==="principal_repaid").reduce((n:number,x:any)=>n+Number(x.amount),0);
    const returnPaidTotal=(allLedger||[]).filter((x:any)=>x.entry_type==="return_paid").reduce((n:number,x:any)=>n+Number(x.amount),0);
    const {data:commitForSettlement}=await admin.from("funding_commitments").select("*").eq("id",paid.commitment_id).single();
    const returnBreakdown=await calculateFundingReturn(commitForSettlement);
    const gross=Number(returnBreakdown.gross_return||0);
    const contractualReturn=Math.max(0,Number(returnBreakdown.net_return||0));
    const fullySettled=repaidPrincipal>=receivedPrincipal-0.01&&returnPaidTotal>=contractualReturn-0.01;
    await admin.from("funding_commitments").update({status:fullySettled?"fully_settled":"partially_settled",updated_at:new Date().toISOString()}).eq("id",paid.commitment_id);
    await audit("settlement",id,"paid_and_posted",before,paid);return out({success:true,record:paid,commitment_status:fullySettled?"fully_settled":"partially_settled"});
  }
  return out({error:"Unsupported funding action."},400);
 }catch(e){console.error("Funding workflow",e);return out({error:"Funding workflow could not be completed."},500);}
});