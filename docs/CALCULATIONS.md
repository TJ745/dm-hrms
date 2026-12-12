# Dm HR — Calculation Specification

| | |
|---|---|
| Version | 1.0 (approved 2026-12-08). The **VERIFY** preset values in §10 still need legal confirmation before launch (PRD Q5). |
| Date | 2026-12-08 |
| Related | [PRD.md](PRD.md) §6, [MODULES.md](MODULES.md) G–L |

This document defines how Dm HR computes attendance, overtime, leave, payroll, social insurance, loans, end-of-service and final settlements. The **worked examples (IDs such as `PAY-01`) are binding test cases**: the Phase 9–12 test suites must reproduce them exactly.

> **Legal notice.** Saudi Labor Law **presets** are defaults that a tenant can change. Each preset value has a source and a verification status in §10. Values marked **VERIFY** must be confirmed against the official law text or by a Saudi legal advisor before launch (PRD Q5). The engine never hard-codes a preset value: everything comes from effective-dated configuration.

---

## 1. Conventions

### 1.1 Numbers and rounding
- Money and rates use **exact decimal arithmetic** (decimal.js in code, `NUMERIC` in PostgreSQL). Floating-point numbers are never used for money.
- Storage precision: money `NUMERIC(19,4)`, percentages and rates `NUMERIC(9,6)`, leave days `NUMERIC(9,4)`, minutes as integers.
- Intermediate results are **not rounded**. Each **payslip or settlement line** is rounded to **2 decimals, half-up** (decision D9). Totals are sums of the rounded lines, so a payslip always adds up.
- Leave balances are stored to 4 decimals and shown to 2.

### 1.2 Wage bases
Many rules use a "wage", but which salary components count differs by rule. Each salary component has **flags**, and each rule names the **wage base** it uses:

| Wage base | Used by | Saudi preset (components included) |
|---|---|---|
| `BASIC` | Overtime premium | Basic salary |
| `FIXED_GROSS` | Proration, absence deduction, sick-leave reduction, overtime hourly wage, deduction cap | All fixed monthly earnings |
| `CONTRIBUTORY` | Social insurance | Basic + housing (**VERIFY**) |
| `EOS` | End-of-service award | Basic + housing (**VERIFY**: see §10, item 15) |
| `ENCASHMENT` | Leave encashment | Same as `EOS` (**VERIFY**) |
| `LOAN_CAP` | Loan installment cap | `FIXED_GROSS` (**VERIFY**) |

### 1.3 Effective dating
Salary assignments, components, policies, rate tables and rule sets have `effectiveFrom` and `effectiveTo` dates. A calculation for date *d* uses the versions in effect on *d*. A change mid-period splits the period into segments, and each segment is calculated separately (§3.3).

### 1.4 Time
Timestamps are stored in UTC and converted to the **branch time zone** (default Asia/Riyadh) for attendance logic. Period and date boundaries use the branch's local date.

---

## 2. Service duration

Used for end-of-service, leave entitlement step-ups and loan and leave eligibility.

1. Service runs from the **hire date** up to and including the **last working day**.
2. It is counted as complete **years Y, months M, days D** (calendar arithmetic: from the start date, add whole years, then whole months, then count the remaining days).
3. As a decimal: `serviceYears = Y + M/12 + D/365`.
4. **Excluded periods:** unpaid leave beyond 20 days in a service year is excluded from service (preset; **VERIFY**, Labor Law Art. 116). Each excluded day reduces the service duration by one day.
5. When an employee is rehired, service starts again from the new hire date, unless the rehire is configured as continuous service. A continuous-service rehire needs approval and is audited.

Example: hire 2019-01-01, last day 2026-06-30 → 7 Y 6 M 0 D → **7.5 years**.

---

## 3. Rates and proration

### 3.1 Daily and hourly rates (preset)
- `dailyRate(base) = monthly(base) / 30` (divisor configurable: 30, calendar days in month, or working days in month).
- `hourlyRate(base) = dailyRate(base) / standardDailyHours`, preset 8 hours. So the preset monthly divisor is 240.

### 3.2 Proration for joiners and leavers
A company setting with two methods (PRD Q7):

| Method | Paid fraction for the month |
|---|---|
| `CALENDAR_DAYS` (**preset**) | employed calendar days ÷ calendar days in the month |
| `THIRTY_DAY` | (30 − calendar days before the start date − calendar days after the end date) ÷ 30, floored at 0. A full month is always 30. |

Proration applies to fixed earnings, line by line.

#### `PAY-02`: joiner proration
Employee hired **2026-03-16** (March has 31 days). Fixed salary: basic 7,200.00, housing 1,800.00. Social insurance is left out of this example.

| Line | `CALENDAR_DAYS` (16/31) | `THIRTY_DAY` (15/30) |
|---|---|---|
| Basic | 7,200 × 16/31 = 3,716.129… → **3,716.13** | 7,200 × 15/30 = **3,600.00** |
| Housing | 1,800 × 16/31 = 929.032… → **929.03** | 1,800 × 15/30 = **900.00** |
| **Gross** | **4,645.16** | **4,500.00** |

### 3.3 Mid-period salary changes
When a salary change takes effect mid-month, the month is split into segments at the effective date. Each segment is prorated with the active method, and each component's line is the sum of its segments, rounded once.

---

## 4. Attendance

### 4.1 Definitions
- **Attendance day:** each employee has one record per calendar date of a scheduled shift start. **A night shift belongs to the date it starts.**
- **Scheduled work minutes:** shift duration minus unpaid breaks.
- **Grace period:** a configurable allowance for late arrival and early departure (preset 10 min). In `THRESHOLD` mode (**preset**), the full lateness counts once it exceeds the grace period. In `DEDUCTIBLE` mode, only the minutes beyond the grace period count.
- **Early check-in:** time before the shift start doesn't count as work (preset). Optionally it counts as overtime, subject to approval.
- **Worked minutes:** counted from max(check-in, shift start) to the check-out, minus unpaid breaks. Unpaid breaks are the scheduled break or the actual breaks punched, depending on the company setting (preset: scheduled).
- **Late, early departure and short minutes** are recorded on the attendance day. Automatic money deductions for lateness are **off by default**. A company can configure lateness deductions (minute-based or in tiers) as a payroll deduction component.
- **Absence:** a scheduled working day with no check-in, no approved leave and no holiday → absent. An absent day is unpaid unless a correction or leave covers it.
- **Split shifts:** each segment is evaluated on its own. The day's figures are the sums over its segments.

#### `ATT-01`: late arrival and early departure
Shift 08:00–17:00, 60-minute unpaid break → scheduled 480 min. Grace 10 min (THRESHOLD mode). Check-in 08:25, check-out 16:40.
- Late = **25 min**. In DEDUCTIBLE mode it would be 15.
- Early departure = **20 min**.
- Worked = (16:40 − 08:25) − 60 = 495 − 60 = **435 min**.
- Short = 480 − 435 = **45 min**. Overtime = 0.

#### `ATT-02`: night shift with overtime
Shift 22:00–06:30, 30-minute break → scheduled 480 min. Attendance date **2026-03-10**. Check-in 2026-03-10 21:55, check-out 2026-03-11 07:10. Minimum overtime block 30 min.
- Work starts at the shift start, 22:00, because the early check-in doesn't count.
- Worked = (07:10 − 22:00) − 30 = 550 − 30 = **520 min**.
- Overtime candidate = 520 − 480 = **40 min**. That is at least 30, so it is recorded as **pending overtime (40 min)**, which needs approval (preset).
- Late = 0. Early departure = 0.

#### `ATT-03`: absence and correction
2026-03-15 is a scheduled working day. There are no punches, no leave and no holiday → **absent (1 day)**. An attendance correction is approved with check-in 08:02 and check-out 17:05 → the day is recalculated: late 0 (2 minutes is within grace), worked 480 + 5 = 485 → overtime candidate 5 min, which is below the 30-minute minimum, so **overtime 0**, status **present**.

### 4.2 Geofence and QR validation
- **Geofence:** a check-in is inside the fence when the haversine distance from the branch geofence centre is at most `radius + min(reportedAccuracy, accuracyAllowance)`. Preset accuracy allowance: 50 m. A check-in outside the fence is either rejected or accepted with an "out of fence" flag that needs approval (a company setting; preset: rejected).
- **QR:** the code shown on a kiosk changes every 30 s (configurable). It is signed and contains (station, time window). It is valid for the current window and the one before it. Replaying a token for the same employee is rejected.
- Every check-in stores: method, coordinates, accuracy, the mock-location flag (on Android), device ID, IP, and the UTC time from the server. **The server's clock is authoritative.** The device time is stored for reference only.

### 4.3 As built in Phase 9 (approved 2026-12-09)
The rules in §4.1 and §4.2 are in `packages/business-logic/src/attendance/`. The golden cases `ATT-01` to `ATT-03` pass as written. Where §4.1 left something open, the code does this:
- **Grace-excused minutes count as worked.** Lateness or early departure that the grace period forgives is added back to the worked time, as long as the day has a check-out. This is what makes `ATT-03` come to 485 worked minutes (08:02–17:05 less a 60-minute break would otherwise be 483). In THRESHOLD mode nothing is excused once the grace is exceeded (`ATT-01`: 435). In DEDUCTIBLE mode the grace minutes are excused, and the rest count.
- **Statuses.**
  - Before a day closes, a working day with no punches has no status yet; a day with an open check-in shows as present (or partial, if late).
  - Once the day closes, no check-in makes it **absent**, and a missing check-in or check-out makes it **incomplete** (no worked time is counted).
  - A finished day with short minutes or a missed segment of a split shift is **partial**; otherwise it is **present**.
  - Rest days and holidays keep their status, with worked time recorded.
  - A day with no schedule records the time worked but expects nothing, and creates no overtime.
- **When a day closes.** 240 minutes after the end of its last segment. For a day off, 240 minutes after midnight that ends it. The hourly `attendance.close` job calculates closed days, looking back 7 days.
- **Which date a punch belongs to** is decided once, when it is recorded, and stored with it:
  - A check-in belongs to last night's shift while that shift can still be closed, unless today's shift starts within 120 minutes.
  - A check-out belongs to yesterday when yesterday has an open check-in and is still within reach. For a day off, that means up to 06:00.
- **Split shifts.** Punches go to the nearest segment, split at the midpoint of the gap between segments. Each segment has its own grace.
- **Breaks.** A floating unpaid break is taken first from time already spent away between a check-out and a check-in. A fixed break is deducted only where it overlaps time worked. When the company punches breaks, the punched breaks beyond the paid allowance are deducted instead.
- **Duplicates.** A punch of the same type within the company's duplicate window is ignored and not stored. The window's preset is 2 minutes (D56).
- **Geofence.** A device that doesn't report its accuracy, or reports a negative one, gets no allowance. Branches without an active geofence accept any location, and the location is still recorded. The employee's extra punch branches count too: the first fence the punch is inside wins.
- **QR.** A token is valid in the window it was issued for and the next one, so with the 30-second preset a scan is good for 30–60 seconds. Each employee may use a station once per window.
- **Payroll lock.** Days locked by payroll (Phase 11) are never recalculated. Corrections and manual punches on them are refused for now; payroll adjustments come with payroll.

---

## 5. Overtime

### 5.1 What counts as overtime
1. Worked minutes beyond the scheduled minutes of a working day, if they exceed the minimum block (preset 30 min).
2. **All** worked minutes on a rest day or a public holiday.
3. Overtime needs approval before it is paid (preset). It can be pre-approved through an overtime request, or approved afterwards from the attendance record.

### 5.2 Pay formula (preset follows Art. 107; **VERIFY**)
```
overtimeHourlyPay = a × hourlyRate(FIXED_GROSS) + b × hourlyRate(BASIC)
preset: a = 1, b = 0.5
```
Alternative mode: `overtimeHourlyPay = m × hourlyRate(base)`, with configurable *m* and base, and an optional separate multiplier for rest days and holidays.

**Time off in lieu (compensatory leave):** when the employee agrees, approved overtime hours can be credited as hours of a "compensatory leave" leave type instead of being paid (2025 amendments; **VERIFY**). Each overtime approval records which option was chosen.

#### `OT-01`
Fixed gross 13,500.00 (basic 10,000.00, housing 2,500.00, transport 1,000.00), **10 approved overtime hours** on working days.
- hourlyRate(FIXED_GROSS) = 13,500 / 240 = 56.25
- hourlyRate(BASIC) = 10,000 / 240 = 41.6666…
- Hourly overtime pay = 56.25 + 0.5 × 41.6666… = 77.0833…
- Overtime = 10 × 77.0833… = 770.8333… → **770.83**

---

## 6. Leave

### 6.1 Accrual
- **Method (preset): monthly accrual.** Each month the employee accrues `annualEntitlement / 12` days, prorated by calendar days when employment starts or ends mid-month or the entitlement changes mid-month. Alternative methods: annual grant on the anniversary, or a yearly grant up front.
- **Entitlement steps** (preset, annual leave): **21 days/year**, rising to **30 days/year** once 5 years of continuous service are complete (**VERIFY**, Art. 109).
- **Leave year:** the service year (preset) or the calendar year.
- **Ledger:** every change to a balance (accrual, use, adjustment, carry-forward, expiry, encashment) is an append-only ledger entry. The balance is the sum of the ledger. Cancelling leave writes a reversing entry. Nothing is ever edited.
- **Negative balance:** not allowed (preset). A company can allow a negative balance down to a configured limit.

#### `LV-01`: step-up mid-month
Hired 2021-01-10, so 5 years are complete on 2026-01-10. Accrual for January 2026: days 1–9 at 21 days/year, days 10–31 at 30 days/year.
- 1.75 × 9/31 = 0.508064…
- 2.5 × 22/31 = 1.774193…
- Total = 2.282258… → stored **2.2823** days

#### `LV-02`: joiner accrual
Hired 2026-03-16. March accrual = 1.75 × 16/31 = 0.903225… → stored **0.9032** days.

### 6.2 Carry-forward and expiry
Each policy sets a carry-forward cap (days), an expiry period for carried days, and what happens to days above the cap (expire, or encash if the policy allows). **Saudi preset: carry-forward allowed with no cap and no expiry**, because forfeiting annual leave may conflict with Art. 109–111 (**VERIFY**). A company that sets a cap gets a warning that the rule has legal implications.

#### `LV-04`: carry-forward with a cap (company-configured)
Balance at the end of the year 12.5 days, cap 10 days, excess set to expire → ledger: carry-forward **10.0000**, expiry **−2.5000**.

### 6.3 Sick leave tiers (preset, Art. 117)
Within one sick-leave year: the first **30 days at full pay**, the next **60 days at 75%**, the next **30 days unpaid**. The sick-leave year is configurable: rolling 12 months from the first sick day (**preset; VERIFY**), service year, or calendar year. When payroll is calculated, partly paid sick days produce a deduction line:
```
sickDeduction = days × dailyRate(FIXED_GROSS) × (1 − payPercent)
```

#### `PAY-03`: sick leave at 75%
An employee has used 30 full-pay sick days this sick-leave year and takes 10 more in April. Fixed gross 13,500.00.
Deduction = 10 × (13,500 / 30) × 0.25 = 10 × 450 × 0.25 = **1,125.00**

### 6.4 Leave encashment (on exit, or for excess carry-forward where allowed)
```
encashment = unusedDays × dailyRate(ENCASHMENT)
```
#### `LV-05`
12.5 unused days, ENCASHMENT base 12,500.00 → 12.5 × 416.6666… = 5,208.333… → **5,208.33**

### 6.5 Preset leave types
See §10 for the values and their verification status: annual, sick (tiered), maternity, paternity, marriage, bereavement, Hajj, exam, Iddah, unpaid, emergency (company-defined), and compensatory leave (overtime in lieu). Each leave type has: paid percentage, documents required, eligibility (minimum service, gender where the law requires it, a once-per-employment flag), whether it counts against working days or calendar days, and whether public holidays and rest days inside the leave are counted.

### 6.6 As built in Phase 10 (approved 2026-12-10)
The pure rules are in `packages/business-logic/src/leave/`; the ledger, accrual and year end are in `packages/attendance/src/leave/`. `LV-01`, `LV-02` and `LV-04` pass exactly. Where §6.1–6.5 left something open, the code does this:
- **Rounding.** Amounts are kept unrounded while calculating and rounded half up to 4 decimals when an entry is written. Each entry is rounded on its own.
- **One entry per month and leave year.** With the service-year basis the anniversary splits a month between two leave years. `LV-01` (hired 2021-01-10) therefore posts **0.5081** to the year ending 2026-01-09 and **1.7742** to the year starting 2026-01-10. Their sum is the golden **2.2823**.
- **When accrual is posted.** Monthly accrual is posted once the month is complete, by the daily job. Until then, "available" also counts the days earned so far in the current month. Anniversary grants are posted on the anniversary; up-front grants on the first day of the leave year. Accrual starts on the later of the hire date and the day the policy starts to apply to the employee. It stops after the last day of employment.
- **Which entitlement applies.** The policy version in effect on the day, and its step for the completed years of service on that day. A step-up mid-month is prorated by calendar days (`LV-01`).
- **Counting a request.** For working-day types, the days the employee's schedule makes working days count. Rest days and public holidays inside the range don't. A day with no schedule falls back on the company's work week and holiday calendar. Calendar-day types count every day. A half day is 0.5: `startHalf` is the afternoon of the first day and `endHalf` the morning of the last. A one-day request can't use both. Hourly leave (compensatory) is one day at a time, in quarter hours.
- **The balance a request is checked against (D55).** It is the balance of the leave year the first day falls in, plus what will have accrued by that day within that year. Add the carry-in still to come from a previous year that isn't closed. Take off what pending requests hold. It may go down to the company's negative allowance, or to zero for hourly leave. A request that crosses into the next leave year takes each day from its own year.
- **Year end.** The year's balance up to the cap moves to the next year as a pair of entries: carry-forward −X in the old year and +X in the new. What's left expires, or is marked for encashment when the policy says so (`LV-04`: +10.0000 carried, −2.5000 expired). With no cap everything moves (the Saudi preset). Carried days unused when their expiry date comes expire then; usage before that date is taken from the carried days first.
- **Sick-pay tiers.** Each new day takes the percent of the tier the employee is in, given the days already approved in the same sick-leave year (rolling 12 months from the first sick day, the service year or the calendar year). A half day that straddles two tiers gets the average of the two. A request past the last tier is refused (`errors.leave.sickExhausted`). Percentages are fixed when the request is approved, from approved days only. Tiers `[30×100, 60×75, 30×0]` give a 5-day request after 28 full-pay days the percents 100, 100, 75, 75, 75.
- **Cancelling and cutting short.** The days not taken are reversed as `usage_reversal` entries in their own leave year. If that year is closed, the reversal goes to the current year.
- **Time off in lieu (D52).** Approved overtime minutes ÷ 60 are credited as hours of compensatory leave, one for one, in the leave year of the approval date.

---

## 7. Payroll run

### 7.1 Calculation order (per employee, per period)
1. **Eligibility:** the employee was employed on at least one day of the period and isn't excluded from this run.
2. **Segments:** the period is split at hire or exit dates and at salary-assignment changes (§3.3).
3. **Fixed earnings:** each fixed component × the proration fraction of each segment.
4. **Variable earnings:** approved overtime (§5), bonuses, commissions, other variable inputs (entered manually or imported from Excel for the period).
5. **Leave and absence deductions:** unpaid leave days and absent days × `dailyRate(FIXED_GROSS)`. Partly paid sick days as in §6.3. Days outside employment are not counted again.
6. **Social insurance** (§8): employee share as a deduction; employer share as an **employer cost** line, which doesn't affect net pay.
7. **Loans and advances** (§9): installments due in this period.
8. **Other deductions:** fixed and variable deduction components, lateness deductions if configured.
9. **Deduction cap check:** if total deductions are more than **50% of the period's earnings** (preset; **VERIFY** Art. 92), the payslip is flagged. Approval is blocked until the payroll officer reschedules installments or records an override with a reason.
10. **Net pay** = earnings − deductions. A negative net blocks approval.
11. **Rounding:** each line is rounded as in §1.1, and totals are sums of the rounded lines.

### 7.2 Run lifecycle and immutability
`Draft → Calculated → In review → Approved (workflow) → Locked → Paid`
- Recalculation is allowed only before approval. Each recalculation produces a new version, and the previous version is kept for comparison.
- **Locked** runs can't be changed: the application refuses changes and a database trigger blocks writes. Corrections are made through **payroll adjustments** (carried into a later period) or a **reversal run**, which negates the original lines and then recalculates. Both need approval.
- Payslips are generated when the run is locked and stored as immutable PDFs, Arabic and English.

#### `PAY-01`: standard month (Saudi employee, legacy social-insurance rates)
Salary: basic 10,000.00, housing 2,500.00, transport 1,000.00 (fixed gross 13,500.00). The month includes 10 approved overtime hours, 2 absent days, and a loan installment of 500.00. Social insurance uses the legacy rates (§8, `SI-01`).

| Line | Calculation | Amount |
|---|---|---|
| Basic | | 10,000.00 |
| Housing | | 2,500.00 |
| Transport | | 1,000.00 |
| Overtime | `OT-01` | 770.83 |
| **Total earnings** | | **14,270.83** |
| Absence (2 days) | 2 × 13,500/30 | −900.00 |
| Social insurance (employee 9.75%) | 12,500 × 9.75% | −1,218.75 |
| Loan installment | | −500.00 |
| **Total deductions** | | **−2,618.75** |
| **Net pay** | | **11,652.08** |
| *Employer social insurance (11.75%)* | *12,500 × 11.75%* | *1,468.75* |
| *Total employer cost* | *14,270.83 + 1,468.75* | *15,739.58* |

Deduction cap: 2,618.75 ≤ 50% × 14,270.83 = 7,135.42 ✓

---

## 8. Social insurance contribution (decision D17)

A configurable contribution scheme. **It does not connect to GOSI.**

- **Scheme:** a named set of **branches** (for example annuities, unemployment insurance (SANED), occupational hazards). Each branch has an employee rate, an employer rate, and an eligibility rule.
- **Eligibility rules:** nationality (Saudi / non-Saudi), a **cohort** by the date the employee was first registered in social insurance (stored on the employee), and an exemption flag.
- **Rate tables are effective-dated**, which supports the scheduled yearly rate increases for new entrants.
- **Contributory wage:** the `CONTRIBUTORY` wage base. Uses the contractual monthly amount, *not* reduced by absences (preset; **VERIFY**). Capped at an effective-dated **ceiling** (preset 45,000.00) and **floor** (preset 1,500.00).
- **Partial months** (joiners and leavers): whether contributions are prorated is a scheme setting (preset: not prorated; **VERIFY**).

### 8.1 Saudi preset scheme (**VERIFY all rates with GOSI's official publications**)
| Branch | Saudi, registered before 2024-07-03 (employee / employer) | Saudi, first registered on or after 2024-07-03 (employee / employer) | Non-Saudi (employee / employer) |
|---|---|---|---|
| Annuities | 9% / 9% | Stepped: 9% until 2025-06-30; 9.5% from 2025-07-01; 10% from 2026-07-01; 10.5% from 2027-07-01; 11% from 2028-07-01 (each rate applies to both employee and employer) | — |
| SANED | 0.75% / 0.75% | 0.75% / 0.75% | — |
| Occupational hazards | 0% / 2% | 0% / 2% | 0% / 2% |

Sources disagree on the step dates for new entrants (see §10). The table follows the majority view.

#### `SI-01`: Saudi, legacy rates
Contributory wage 12,500.00 → employee 9.75% = **1,218.75**; employer 11.75% = **1,468.75**.

#### `SI-02`: ceiling applied
Basic 40,000.00 + housing 10,000.00 = 50,000.00 → capped at 45,000.00 → employee 9.75% = **4,387.50**; employer 11.75% = **5,287.50**.

#### `SI-03`: non-Saudi
Basic 5,000.00 + housing 1,250.00 = 6,250.00 → employee **0.00**; employer 2% = **125.00**.

#### `SI-04`: Saudi new entrant, period December 2026 (10% annuities step)
Contributory wage 12,500.00 → employee 10% + 0.75% = 10.75% = **1,343.75**; employer 10% + 0.75% + 2% = 12.75% = **1,593.75**.

---

## 9. Loans and advances

- **Loan:** principal, number of installments or installment amount, first deduction period. Interest-free (preset). Interest isn't supported in v1, and a request for interest would go to the owner.
- **Schedule:** equal installments rounded to 2 decimals. **The last installment absorbs the rounding difference.**
- **Salary advance:** recovered in full in the next period (preset), or in N installments.
- **Installment cap:** an installment above **10% of `LOAN_CAP` wage** is flagged when the loan is requested (preset; **VERIFY** Art. 92). The company chooses whether to block it or to allow it with the employee's documented consent.
- **Changes:** skipping or deferring an installment, or settling early, creates a new schedule version through approval. Paid installments are never edited.
- **On exit:** the outstanding balance goes to the final settlement (§11).

#### `LN-01`: schedule rounding
Loan 5,000.00 in 3 installments → **1,666.67, 1,666.67, 1,666.66** (sum 5,000.00).

#### `LN-02`: cap flag
LOAN_CAP wage 8,000.00, so the 10% cap is 800.00. A requested installment of 1,000.00 → **flagged: above the cap**.

### 9.1 As built in Phase 11 (approved 2026-12-11)
The pure rules are in `packages/business-logic/src/payroll/` (calculation, social insurance, loan schedules, presets). The run engine, which loads a run's inputs and stores its results, is in `packages/attendance/src/payroll/`. `PAY-01`–`PAY-03`, `OT-01`, `SI-01`–`SI-04`, `LN-01` and `LN-02` pass as unit tests. `PAY-01` (with `OT-01`, `SI-01` and a 500.00 installment) also passes end to end through the engine, the approval and the lock. Where §7–§9 left something open, the code does this:
- **Rounding.** Each line is rounded to 2 decimals, half up. Gross, deductions, net and the employer's cost are sums of the rounded lines.
- **What a regular run pays.** Every employee who worked for the company on at least one day of the month. A salary that changes during the month is split into segments, and each segment is prorated with the company's method (calendar days or a 30-day month).
- **What reduces pay.** Only attendance days that are closed and absent, and approved leave days that are unpaid or partly paid. Approved overtime counts only when it is to be paid. An off-cycle run pays only the inputs entered on it.
- **Social insurance.** The member's first registration date chooses the rate cohort. Without one, the hire date is used. Exempt members contribute nothing. The contributory wage is the contractual amount of the `CONTRIBUTORY` components, held between the floor and the ceiling.
- **Deduction cap.** A run employee whose deductions exceed the cap, or whose net is negative, is flagged. The run can't be submitted until each flag is corrected or a reason is recorded.
- **Staleness.** A run remembers a digest of everything its calculation read. When a salary, an input, attendance, approved overtime or leave, an installment, an adjustment, the employment or the company's payroll settings change, the run must be calculated again before it is submitted, approved or locked.
- **Loans.** The first installment is due in the first open payroll month on or after the requested month. Deferring moves every remaining installment one month later, in a new schedule version. Settling early records the remaining balance as repaid. The LN-02 cap is `loanRecoveryCapPercent` (preset 10%) of the `LOAN_CAP` wage on the day of the request.
- **Reversal.** A reversal run holds the original's lines negated, so the two add up to zero. Locking it marks the original reversed. The original's installments become due again, its adjustments return to approved and the month's attendance unlocks. A new regular run for the month then replaces the original.

---

## 10. Saudi Labor Law presets: sources and verification status

| # | Preset | Value | Legal reference | Status |
|---|---|---|---|---|
| 1 | Annual leave | 21 days/year; 30 after 5 continuous years | Art. 109 | Several sources agree. **VERIFY** official text |
| 2 | Sick leave | 30 days full, 60 days at 75%, 30 days unpaid per year | Art. 117 | Matches the HRSD knowledge centre |
| 3 | Sick-leave year | Rolling 12 months from the first sick day | Implementing regulations | **VERIFY** |
| 4 | Maternity leave | 12 weeks full pay, 6 weeks compulsory after birth | Art. 151 as amended (Royal Decree M/44, 2025) | Secondary sources. **VERIFY** |
| 5 | Paternity leave | 3 days paid | 2025 amendments | Sources disagree. **VERIFY** |
| 6 | Marriage / bereavement | Marriage 5 days; death of spouse, ascendant or descendant 5 days; death of a sibling 3 days | Art. 113 as amended | Secondary sources. **VERIFY** |
| 7 | Hajj leave | 10–15 days (including Eid al-Adha), once, after 2 years of service | Art. 114 | **VERIFY** |
| 8 | Iddah leave (widow) | Per the current text: duration and pay to be confirmed | Art. 160 | **VERIFY** (no value set yet) |
| 9 | Probation | Up to 90 days, extendable by written agreement, 180 days maximum in total; leave days don't count. *Built in Phase 8:* the end is the hire date plus the days, minus one (90 days from 1 March ends 29 May); an extension is checked against 180 days counted from the hire date. Leave days extending probation come with the leave module (Phase 10) | Art. 53 as amended | Secondary sources. **VERIFY** |
| 10 | Notice period (open-ended contract, monthly paid) | Employee 30 days; employer 60 days | Art. 75 as amended | Secondary sources. **VERIFY** |
| 11 | Working hours | 8 h/day, 48 h/week; Ramadan 6 h/day, 36 h/week (applied through a Ramadan schedule; see MODULES.md §H) | Art. 98 | **VERIFY** |
| 12 | Overtime pay | Hourly wage + 50% of the basic hourly wage | Art. 107 | One secondary source says 125%/150%. **VERIFY** |
| 13 | Time off in lieu of overtime | Allowed with the employee's agreement | 2025 amendments | Secondary sources. **VERIFY** |
| 14 | End-of-service award | ½ month's wage per year for the first 5 years, 1 month per year after that; fractions of a year pro rata; based on the last wage | Art. 84 | Matches HRSD |
| 15 | End-of-service wage base | Basic + housing | Art. 2 ("wage") and practice | **UNRESOLVED**: sources don't settle which allowances count. **VERIFY**; configurable per component |
| 16 | Resignation reduction | < 2 years: 0; 2–5: ⅓; 5–10: ⅔; ≥ 10: full | Art. 85 | Matches HRSD |
| 17 | Full-award exceptions | Cases listed in Art. 87 (e.g. force majeure; a female worker within 6 months of marriage or 3 months of giving birth) | Art. 87 | **VERIFY** complete list |
| 18 | No award | Dismissal under Art. 80 | Art. 80 | Matches HRSD |
| 19 | Excluded service | Unpaid leave beyond 20 days per year | Art. 116 | **VERIFY** |
| 20 | Deduction caps | Total deductions ≤ 50% of the wage; loan recovery ≤ 10% of the wage | Art. 92 | **VERIFY** |
| 21 | Final payment due | Within 1 week of the end of employment; 2 weeks after a resignation | Art. 88 | Single source. Used only for the reminder date |
| 22 | Social insurance | See §8.1 | Social Insurance Law (2024) and GOSI rules | Sources disagree on the new-entrant steps. **VERIFY** |
| 23 | Public holidays | Eid al-Fitr: 4 days from the day after 29 Ramadan. Eid al-Adha: 4 days from 9 Dhu al-Hijjah (the Day of Arafah). Founding Day (22 Feb) and National Day (23 Sep), 1 day each. Hijri dates are estimated from the Umm al-Qura calendar, and HR confirms or edits every date before saving (D43) | Implementing regulations | **VERIFY** the number of days each year; Hijri dates are confirmed every year |

**Sources consulted on 2026-12-08** (secondary sources are marked *):
- HRSD knowledge centre: [Art. 84 / end-of-service](https://hrsd.gov.sa/en/knowledge-centre/articles/317), [related article](https://hrsd.gov.sa/en/knowledge-centre/articles/316), [article 325](https://hrsd.gov.sa/en/knowledge-centre/articles/325)
- [Implementing Regulations of the Labor Law (HRSD PDF)](https://www.hrsd.gov.sa/sites/default/files/2023-02/The%20Implementing%20Regulations%20of%20Labor%20Law%20and%20its%20Annexes.pdf)
- [Labor Law, English translation (HRDF)](https://hrdf.org.sa/media/eacale2o/labor-low-en.pdf) · [ILO summary](https://www.ilo.org/media/481841/download)
- 2025 amendments*: [Al Arabiya](https://english.alarabiya.net/News/saudi-arabia/2025/02/21/saudi-arabia-amends-labor-law-extends-maternity-leave), [Rödl & Partner](https://www.roedl.com/en/insights/saudi-arabia-labor-law-amendments-impact/), [Keyt guide](https://keyt.cloud/guides/saudi-leave-overtime/)
- Overtime*: [Mondaq, Article 107](https://webiis08.mondaq.com/saudiarabia/employee-rights-labour-relations/1713948/understanding-overtime-pay-under-article-107-of-the-saudi-labor-law)
- Social insurance*: [Teamed: GOSI and the 2025 amendments](https://www.teamed.global/gulf-employment-law/saudi-gosi-and-2025-amendments), [SCPL: GOSI rates 2026](https://scplksa.com/gosi-contributions-saudi-arabia)

---

## 11. End-of-service and final settlement

### 11.1 End-of-service award (rule set; Saudi preset rows 14–19)
```
fullAward = W × ( 0.5 × min(S, 5) + 1.0 × max(S − 5, 0) )
  W = monthly EOS wage base on the last working day
  S = serviceYears (§2)

award = fullAward × factor(exitReason, S)
```
| Exit reason | Factor (preset) |
|---|---|
| Ended by the employer (not Art. 80), contract expiry, mutual agreement **(VERIFY)**, death, disability | 1 |
| Resignation | S < 2 → 0; 2 ≤ S < 5 → ⅓; 5 ≤ S < 10 → ⅔; S ≥ 10 → 1 |
| Resignation that falls under an Art. 87 exception | 1 |
| Dismissal under Art. 80 | 0 |

Rule sets are effective-dated and a tenant can copy and edit them (decision D12). The tiers, factors and exit-reason mapping are all data, not code.

| ID | Scenario | Calculation | Award |
|---|---|---|---|
| `EOS-01` | Ended by employer; hired 2019-01-01, last day 2026-06-30 (S = 7.5); W = 12,500 | 12,500 × (2.5 + 2.5) = 62,500 | **62,500.00** |
| `EOS-02` | Same, but resignation (5 ≤ S < 10 → ⅔) | 62,500 × ⅔ = 41,666.666… | **41,666.67** |
| `EOS-03` | Resignation; hired 2023-03-01, last day 2026-06-30 (S = 3 + 4/12); W = 12,500 | full = 12,500 × 0.5 × 10/3 = 20,833.333…; × ⅓ = 6,944.444… | **6,944.44** |
| `EOS-04` | Resignation after 1 Y 11 M (S < 2) | factor 0 | **0.00** |
| `EOS-05` | Same as EOS-03, but an Art. 87 exception applies | 20,833.333… × 1 | **20,833.33** |
| `EOS-06` | Dismissal under Art. 80, any service | factor 0 | **0.00** |
| `EOS-07` | Ended by employer; S = 12.25; W = 20,000 | 20,000 × (2.5 + 7.25) = 195,000 | **195,000.00** |
| `EOS-08` | Same as EOS-07, but resignation (S ≥ 10) | factor 1 | **195,000.00** |

### 11.2 Final settlement statement
Lines (each configurable and each can be overridden with a reason, audited):
1. Unpaid salary for the final period (net, calculated by the payroll engine for the partial period)
2. End-of-service award (§11.1)
3. Leave encashment (§6.4)
4. Notice-period compensation: what is owed to the employee, or by the employee, when notice isn't served (preset per row 10; **VERIFY**)
5. Other earnings or deductions entered manually (with a reason)
6. Outstanding loan and advance balances (deduction)

Workflow: draft → calculated → approved (workflow) → locked → paid. A locked settlement can be corrected only through a reversal or an adjustment.

#### `FS-01`
Scenario `EOS-01`. The employee is Saudi with legacy social-insurance rates and a fixed gross of 13,500.00 (basic 10,000.00, housing 2,500.00, transport 1,000.00). June 2026 salary is unpaid. 12.5 days of leave are unused. The loan balance is 3,000.00. Notice was served.

| Line | Calculation | Amount |
|---|---|---|
| Unpaid salary June 2026 (net) | 13,500.00 − 1,218.75 social insurance | 12,281.25 |
| End-of-service award | `EOS-01` | 62,500.00 |
| Leave encashment | `LV-05` | 5,208.33 |
| Loan balance | | −3,000.00 |
| **Net final settlement** | | **76,989.58** |

### 11.3 As built in Phase 12 (approved 2026-12-11)
- **Service.** Whole months from the hire date to the day after the last working day, less excluded days, then the remaining days; `serviceYears = Y + M/12 + D/365`. Unpaid leave beyond the rule set's threshold (20 days) in a service year is excluded.
- **Wage (W).** The monthly fixed earnings marked as EOS wage base on the last working day (basic, housing and transport in the preset: 12,500.00 in FS-01).
- **Factors.** As §11.1; `other` exits have factor 1, and the Art. 87 flag (with a reason) gives a resignation factor 1 (D64).
- **Unpaid salary (D61).** The months after the last closed regular run, up to the last working day, calculated by the payroll engine without loan installments; the net is the line.
- **Notice (D63).** `unserved = notice days − (last working day − notice given)`, at least 0; `amount = unserved × monthly fixed gross ÷ 30`, positive on termination by the employer and negative on resignation. Served notice gives 0.00.
- **Leave encashment.** Annual leave balance at the last working day × encashment base ÷ 30 (LV-05).
- **Loans.** The due installments of active loans, as one deduction.
- `FS-01` passes end to end (76,989.58), with `EOS-01`–`EOS-08`.

---

## 12. Golden test-case index

| Area | Cases |
|---|---|
| Attendance | ATT-01, ATT-02, ATT-03 |
| Overtime | OT-01 |
| Leave | LV-01, LV-02, LV-04, LV-05, PAY-03 |
| Payroll | PAY-01, PAY-02, PAY-03 |
| Social insurance | SI-01, SI-02, SI-03, SI-04 |
| Loans | LN-01, LN-02 |
| End-of-service | EOS-01 … EOS-08 |
| Final settlement | FS-01 |
| Reports (§13) | RP-01 … RP-07 |

Phase 2 (TESTING.md) expands each area with boundary and failure cases, for example:
- service of exactly 2, 5 and 10 years
- a February joiner under the `THIRTY_DAY` method
- the contributory-wage ceiling and floor
- negative net pay
- recalculating a locked run, which must be rejected
- overlapping effective dates, which must be rejected

## 13. Reports and analytics (D77, Phase 16 — approved 2026-12-13)

The report formulas live in `packages/reports/src/formulas.ts` and are tested alone. Rates are percentages rounded half-up to 2 decimals, and are empty when the base is zero.

**Who is employed on a date.** An employment period covers the date when `hire_date ≤ date` and the exit date is empty or on or after the date (the exit date is the last day employed). Positions (company, branch, department, grade) are the employment record in effect on the date, as on the employee pages.

| Measure | Formula |
|---|---|
| Headcount on a date | Employees (not deleted) with an employment period covering the date |
| Turnover | Leavers (exit date in the range) ÷ ((headcount on the start date + headcount on the end date) ÷ 2) × 100. Voluntary = resignations; every other exit type is involuntary |
| Retention | Employees employed on the start date and on the end date ÷ headcount on the start date × 100 |
| Average tenure | Mean years of service of the employees employed on the end date. Years of service count as the end-of-service calculation counts them (§11.1: Y + M/12 + D/365, no exclusions), rounded to 2 decimals |
| Attendance rate | Days present ÷ scheduled working days × 100. Present = `present` and `partial` days (late days are `present` or `partial` with late minutes). Scheduled = `present`, `partial`, `absent` and `incomplete` days; leave, holidays and rest days are left out. An incomplete day counts against the rate until it is corrected |
| Leave liability | Annual leave balance of the leave year in effect on the date (the ledger balance; pending requests are not deducted until approved) × the monthly leave-encashment base ÷ 30, as the final settlement pays unused leave (§11.2). A negative balance owes nothing |
| Overtime cost | Overtime lines (`OVERTIME`, `OVERTIME_REST` and their `REV:` reversals) of final runs whose period ends in the range |
| Payroll figures | Final runs (locked, paid, and reversed runs with their reversal runs, so a reversed month nets to zero) whose period ends in the range; each employee's current calculation only. A row sits in the run's company and the branch and department the run recorded |
| Period variance | Per company, the latest period ending in the range against the month before it: change = current net − previous net; change % = change ÷ |previous net| × 100 (empty when the previous net is zero) |
| Outstanding loan | The due installments of the active schedule; repaid = principal − outstanding |

**Golden cases**

| Case | Input | Expected |
|---|---|---|
| RP-01 | 3 leavers; headcount 50 at the start, 46 at the end | Turnover 6.25% |
| RP-02 | 47 of 50 still employed; 2 of 3 | Retention 94%; 66.67% |
| RP-03 | 19 days present of 20 scheduled | Attendance rate 95% |
| RP-04 | Hired 2020-01-01, as of 2024-12-31; hired 2024-07-01, as of 2024-12-31; tenures 5, 0.5 and 2.25 | 5 years; 0.5 years; average 2.58 |
| RP-05 | 12.5 days, base 9,000; 10 days, base 10,000; −2 days | Daily wage 300.00, liability 3,750.00; daily wage 333.33, liability 3,333.33; liability 0.00 |
| RP-06 | Exit types resignation, termination | Voluntary, involuntary |
| RP-07 | Previous net 1,000, current 1,100; previous 0, current 500 | Change 100.00 (10%); change 500.00 (no %) |
