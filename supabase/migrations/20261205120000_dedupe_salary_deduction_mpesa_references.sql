-- Prevent the same M-PESA receipt from being recorded twice as a salary deduction.
-- This does not add or modify any Finance ledger transactions.
CREATE UNIQUE INDEX IF NOT EXISTS staff_salary_deductions_mpesa_reference_uidx
ON public.staff_salary_deductions (mpesa_reference)
WHERE mpesa_reference IS NOT NULL AND btrim(mpesa_reference) <> '';
