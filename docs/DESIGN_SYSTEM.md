# Dm HR — Design System

| | |
|---|---|
| Version | 1.0 (approved 2026-12-08) |
| Date | 2026-12-08 |
| Visual reference | Design canvas "Dm HR — Design System & Key Screens": https://claude.ai/artifact/QZavcqsk8hHRjkXJDLQ5jw (private to the owner) |
| Implemented in | `packages/ui` (web, shadcn/ui based, ARCHITECTURE §3) and a token module for the Expo apps, from Phase 4 |
| Related | PRD §10 (localization), PRD §12.6 (accessibility), API_AND_SERVER_ACTIONS §2 (error codes), PERMISSIONS (field-level and scope rules), TESTING (axe checks) |

This document is the written form of the design system. When it disagrees with the canvas, this document wins. Token names below are the names used in code.

## 1. Principles

1. **Calm and dense.** HR and payroll staff work in tables all day. Use quiet colours, compact rows and clear hierarchy. Avoid decoration.
2. **Bilingual by construction.** Arabic is the default language (PRD §3). Every component is built with logical properties (start/end), so it mirrors without a second layout.
3. **Numbers are content.** Money, days and hours use tabular figures, are aligned to the end of the column, and always show their unit or currency.
4. **Say what happened, then what to do.** Every empty, error and warning state gives one clear next step.
5. **Never colour alone.** Status always comes with an icon or a text label.

## 2. Colour

### 2.1 Primary (teal) and neutral (slate)

| Token | Hex | Use |
|---|---|---|
| `teal-50` | `#F0FDFA` | Selected row, subtle highlight |
| `teal-100` | `#CCFBF1` | Subtle fill, avatar background |
| `teal-200` | `#99F6E4` | Highlight border |
| `teal-300` | `#5EEAD4` | Decorative only |
| `teal-500` | `#14B8A6` | Decorative only |
| `teal-600` | `#0D9488` | Chart slot 1, progress bars |
| `teal-700` | `#0F766E` | **Primary**: buttons, links, focus ring, active nav |
| `teal-800` | `#115E59` | Primary hover and pressed |
| `teal-900` | `#134E4A` | App sidebar and mobile header |
| `slate-0` | `#FFFFFF` | Surface (cards, tables, inputs) |
| `slate-50` | `#F8FAFC` | Page canvas, table header |
| `slate-100` | `#F1F5F9` | Hover fill, row dividers, chips |
| `slate-200` | `#E2E8F0` | Borders |
| `slate-300` | `#CBD5E1` | Input borders |
| `slate-400` | `#94A3B8` | Disabled icons, decorative only, **never text** |
| `slate-500` | `#64748B` | Placeholder and muted text (the lightest text allowed on white) |
| `slate-600` | `#475569` | Secondary text, captions |
| `slate-700` | `#334155` | Body text in long passages |
| `slate-800` | `#1E293B` | Strong text |
| `slate-900` | `#0F172A` | Headings and default text |

Contrast: `teal-700` on white is about 5.5:1, and white on `teal-700` passes for button labels. Every text pair in this table meets WCAG AA (4.5:1) except `slate-400`, which is never used for text.

### 2.2 Status

| Status | Text and icon | Background | Border | Meaning |
|---|---|---|---|---|
| `success` | `#15803D` | `#F0FDF4` | `#BBF7D0` | Approved, present, paid, valid |
| `warning` | `#B45309` | `#FFFBEB` | `#FDE68A` | Pending, expiring, late, past due |
| `danger` | `#B91C1C` | `#FEF2F2` | `#FECACA` | Rejected, absent, expired, errors, destructive actions |
| `info` | `#1D4ED8` | `#EFF6FF` | `#BFDBFE` | Draft, in progress, notices, trial |

Status colours are reserved for meaning. They are never used as chart series or decoration.

### 2.3 Charts

Charts follow a fixed categorical order, never cycled:

| Slot | Hex |
|---|---|
| 1 | `#0D9488` (teal) |
| 2 | `#D9661F` (orange) |
| 3 | `#3B6FD9` (blue) |
| 4 | `#C2569B` (magenta) |

- The palette passed an automated check for colour-blind separation (worst adjacent ΔE 10.2) and 3:1 contrast on white. The brand teal `#0F766E` failed that check, which is why slot 1 is `teal-600`.
- At most 4 series per chart. Anything more folds into "Other" or becomes small multiples.
- A series keeps its colour when filters change. Colour follows the entity, never its rank.
- One y-axis per chart. Labels and values use text colours, never the series colour.
- A legend whenever there are two or more series. A single series is named by the chart title.
- Every chart has a hover tooltip and a table view (also its accessible fallback).
- **RTL:** a chart's time axis still runs left to right in Arabic. The chart container gets `dir="ltr"`; titles, legends and tooltips stay RTL.
- Library: Recharts (D16).

### 2.4 shadcn/ui variable mapping

| shadcn variable | Token |
|---|---|
| `--background` | `slate-50` |
| `--foreground` | `slate-900` |
| `--card`, `--popover` | `slate-0` |
| `--primary` / `--primary-foreground` | `teal-700` / white |
| `--secondary` / `--secondary-foreground` | `slate-100` / `slate-900` |
| `--muted` / `--muted-foreground` | `slate-100` / `slate-600` |
| `--accent` / `--accent-foreground` | `teal-50` / `teal-800` |
| `--destructive` | `danger` text colour `#B91C1C` |
| `--border` | `slate-200` |
| `--input` | `slate-300` |
| `--ring` | `teal-700` |
| `--chart-1` … `--chart-4` | chart slots 1–4 |
| `--sidebar` | `teal-900` |

**Theme:** light only in v1 (decision D24). A dark theme would need its own validated values, not an automatic inversion.

## 3. Typography

### 3.1 Families (decision D23)

| Role | Family | Notes |
|---|---|---|
| Latin UI | IBM Plex Sans 400/500/600/700 | |
| Arabic UI | IBM Plex Sans Arabic 400/500/600/700 | Designed as a companion to Plex Sans, so mixed Arabic and English lines match in weight and height |
| Codes and references | IBM Plex Mono 400/500 | Request references, employee numbers in tables, calculation traces |

- All three are open-source (SIL Open Font License), so they can be self-hosted and embedded in payslip PDFs.
- **Web:** served from our own domain with `next/font`, with no runtime request to a font CDN (PDPL, D19).
- **PDFs:** embedded in the headless Chromium templates (ADR-0012).
- **Mobile:** bundled with `expo-font`.
- The design canvas loads Google Fonts for convenience only.

### 3.2 Scale

| Token | Size / line height (Latin) | Arabic line height | Weight | Use |
|---|---|---|---|---|
| `display` | 30 / 38 | 48 | 600 | Page hero numbers, payroll title |
| `heading-1` | 24 / 32 | 38 | 600 | Page title |
| `heading-2` | 20 / 28 | 32 | 600 | Section title |
| `heading-3` | 16 / 24 | 26 | 600 | Card title |
| `body` | 14 / 20 | 24 | 400 | Default text |
| `table` | 13 / 18 | 22 | 400 | Table cells, dense lists |
| `caption` | 12 / 16 | 20 | 500 | Hints, metadata, labels |
| `numeric` | 14 / 20 | 24 | 500 | Amounts, `font-variant-numeric: tabular-nums` |

- Arabic uses the same font sizes with taller lines (about 1.6× the size), applied automatically under `:lang(ar)`.
- Mobile body text is 15 px and the touch label size is 16 px.
- Sentence case everywhere. Uppercase only for small section labels in Latin, never in Arabic.

### 3.3 Numbers, money and dates

- **Digits:** Western digits (0–9) by default, with a per-user preference for Eastern Arabic digits (٠–٩) (PRD §10, `user.digit_preference`).
- **Money:** two decimals with thousands separators, and the currency always shown. English: `SAR 13,500.00`. Arabic: `13,500.00 ر.س`. Amounts are end-aligned in tables. Negatives use a minus sign (`−900.00`), not brackets.
- **Dates:**
  - English: `Sun 15 Mar 2026` or `15 Mar 2026`.
  - Arabic: `الأحد 15 مارس 2026`.
  - Ranges use an en dash: `29 Mar – 2 Apr`.
  - Times are 24-hour (`08:00–14:00`).
  - When the user has "Show Hijri dates" on, the Umm al-Qura date is shown after the Gregorian one (`· 26 Ramadan 1447`).
- **Hijri entry** (PRD §10 deferred this to Phase 3; decision D25):
  - The date picker offers Hijri entry on the **expiry date of identity records and documents** (`employee_identity.expiry_date`, `document.expiry_date`). Dates are stored in Gregorian, and the `expiry_entered_hijri` flag records the choice.
  - The picker opens in Hijri for Iqama, national ID and border number, and in Gregorian for passports, visas and other documents.
  - Every other date field is Gregorian only.

## 4. Spacing, shape, elevation and sizing

| Group | Values |
|---|---|
| Spacing (4 px grid) | `space-1` 4, `space-2` 8, `space-3` 12, `space-4` 16, `space-5` 20, `space-6` 24, `space-8` 32, `space-10` 40, `space-16` 64 |
| Radius | `sm` 4 (pills in tables), `md` 6 (buttons, inputs), `lg` 8 (cards, menus), `xl` 12 (dialogs, panels, mobile cards) |
| Elevation | `flat` (border only: cards on the canvas), `raised` (menus, popovers, toasts), `overlay` (dialogs, drawers) |
| Control height | 32 small, **36 default on desktop**, **44 minimum on touch** (mobile and kiosk). Mobile primary buttons are 48–52 |
| Focus | 2 px `teal-700` ring with a 2 px white offset, on every interactive element, using `:focus-visible` |
| Layout | Sidebar 240 px (collapses to icons below 1280 px, becomes a drawer below 1024 px). Content max width 1440 px. Page padding 24–28 px on desktop, 16 px on mobile |
| Icons | Lucide (the shadcn/ui default), 2 px stroke, 16 px in dense UI and 20 px in navigation. Icons that only decorate are `aria-hidden`; icon-only buttons have an `aria-label` |

## 5. Direction (LTR and RTL)

- `<html lang dir>` is set from the user's language. Components use only logical CSS (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `border-s`), never `left` or `right`.
- **Flip:** sidebar side, chevrons and back arrows, progress and stepper direction, table column order, drawers (always open from the end side), breadcrumb separators.
- **Don't flip:** clocks and time icons, checkmarks, media controls, a chart's time axis, phone numbers, IBANs, employee numbers and other codes, calculation traces.
- **Isolate** values in the other direction with `<bdi>` (or `unicode-bidi: isolate`). Examples: an English name, an employee number or a time range inside Arabic text.
- Mixed-language inputs (such as "Full name (Arabic)") set their own `dir`.
- A CI check fails the build on physical `left`/`right` utilities in `packages/ui` and `apps/web` (Phase 4).

## 6. Component inventory

All web components start from shadcn/ui primitives (Radix underneath) and are restyled with these tokens. The phase column shows when each one is first needed.

| Component | Base | Key rules | Phase |
|---|---|---|---|
| Button | shadcn `Button` | Variants: primary, secondary (outline), ghost, destructive, icon. States: hover, focus, disabled, loading (spinner plus a verb, such as "Calculating…"). One primary button per view | 4 |
| Text input, textarea | `Input`, `Textarea` | Label above, hint below, error below with an icon. Errors come from Zod and the server result (API_AND_SERVER_ACTIONS §2). Required fields marked in the label | 4 |
| Money input | custom on `Input` | Currency prefix, end-aligned, tabular figures. Parsed with decimal.js, never `parseFloat` | 7 |
| Date and date-range picker | `Calendar` + `Popover` | Gregorian by default. Hijri hint and entry where §3.3 allows. Week starts Sunday | 8 |
| Select, combobox | `Select`, `Command` | Searchable when there are more than 10 options | 4 |
| Checkbox, radio, switch, segmented control | shadcn equivalents | 44 px hit area on touch | 4 |
| Data table | TanStack Table + shadcn `Table` | Server-side sort, filter and pagination. Sticky header and first column. Row selection with bulk actions. Column chooser. Money end-aligned. Sensitive columns are left out on the server when the user lacks the permission, never just hidden | 7 |
| Filter bar and chips | custom | One row above the table. Each active filter is a removable chip. "Clear filters" link | 7 |
| Status pill | custom | Status colours with a label. In tables, a small radius pill with no icon is allowed because the text label carries the meaning | 4 |
| Stat tile | custom | Label, value, and one line of context in words. Optional progress bar for part-of-whole. No red/green arrows | 13 |
| Chart | Recharts | §2.3 | 13 |
| Tabs, breadcrumb, sidebar navigation | shadcn | Active nav item: white text on `teal-900` with a teal-300 start bar. Count badges for pending approvals | 5 |
| Stepper | custom | Done, current (warning colours with "In review" wording) and upcoming steps. Used by payroll runs, settlements and the onboarding wizard | 7 |
| Approval timeline | custom | One entry per step: who, when, comment, and SLA ("due in 18 hours") | 5 |
| Dialog | `Dialog`, `AlertDialog` | Used for confirmations. Irreversible actions (lock payroll, finalize settlement, delete company) require typing a confirmation word | 4 |
| Drawer (sheet) | `Sheet` | Opens from the end side. Used for record detail without leaving a list (payslip detail, request detail) | 7 |
| Toast | `Sonner` (shadcn) | Short past-tense confirmation ("Leave approved."). Never the only place an error is shown | 4 |
| Banner | custom | Full-width, status colours, icon, message and one action. Used for trial, past due, suspended (owner only), Ramadan schedule and run warnings | 5 |
| Avatar | `Avatar` | Initials on `teal-100` when there's no photo | 7 |
| Skeleton | `Skeleton` | §7.2 | 4 |
| Empty state, error state | custom | §7 | 4 |
| Mobile: bottom tab bar, check-in card, quick-action grid, form screen with sticky submit | React Native | 44 px targets, safe areas, the same tokens | 15 |

## 7. States

Every list, table, detail page and widget designs all of these.

### 7.1 Empty
- **First use:** icon, title ("No employees yet"), one sentence explaining the feature, the main action and one shortcut (for example "Import from Excel" plus a template link).
- **No results:** name the active filters, say what was looked for, and offer "Clear filters".
- **Nothing to do:** a short positive line ("You're all caught up"), with no illustration.

### 7.2 Loading
- A skeleton with the same layout as the loaded content, shown after 300 ms. Below 300 ms nothing is shown, to avoid flicker.
- Streaming with React Suspense: each card or table loads on its own, and the page frame never blanks.
- The skeleton pulses, and the pulse stops when the user has reduced motion turned on.
- Long jobs (payroll calculation, exports, PDFs) show progress and a "we'll notify you" message instead of a spinner.

### 7.3 Error
- Plain words: what failed, the reassurance "Nothing was changed" when that's true, a **Try again** button, and the **request reference** (the request ID that is logged with the Sentry event, API_AND_SERVER_ACTIONS §2).
- Field validation errors appear inline under the field. They are summarized at the top only on long forms.

### 7.4 Not found and no access
- **Not found** is also shown for records outside the user's scope and for tenants the user doesn't belong to, so outsiders can't learn whether a record exists (PERMISSIONS: "denied by scope looks like not found"; ARCHITECTURE §5).
- Actions the user isn't allowed to do are not rendered at all, rather than shown disabled.

### 7.5 Subscription (PRD §3.3)

| State | What the user sees |
|---|---|
| Trialing | Info banner with the number of days left and "Choose a plan" |
| Past due | Warning banner for account owners only: full access continues until the grace period ends, then sign-in is blocked except billing and export |
| Suspended | Sign-in is blocked. Account owners land on a page that only offers billing and export |
| Cancelled | A read-only export page for the 90-day retention window |

### 7.6 Mobile offline
- The mobile apps are online-only (D14). With no connection, a banner appears and submit buttons are disabled with the reason. Nothing is queued.

## 8. Patterns

- **App shell:**
  - Sidebar navigation and a top bar with: global search, a company switcher (users with access to more than one company), language toggle (العربية / English), notifications, and the user menu.
  - The tenant name always shows, so a user who belongs to several tenants knows where they are.
- **Approvals inbox:** each item states who, what, the key numbers (such as days and balance after) and the age. Approve and Reject buttons sit on the item. Reject requires a reason.
- **Calculation transparency:** every computed figure (payslip line, leave days, settlement amount) can be expanded to show its formula and inputs in IBM Plex Mono, matching CALCULATIONS.md (see the PAY-01 drawer on the canvas).
- **Sensitive data:** fields such as salary, IBAN and identity numbers are never sent to users without the permission (PERMISSIONS, field-level enforcement), so the UI never masks or hides them with CSS. It leaves the column, field or section out of the layout entirely.
- **Writing:**
  - Short sentences and sentence case.
  - Verbs on buttons ("Submit request", not "OK").
  - No blame in errors.
  - Arabic copy is written, not machine-translated word for word.
  - Every string lives in `packages/i18n` in both languages.

## 9. Accessibility

Target: WCAG 2.1 AA for the core flows (PRD §12.6).

- Contrast as in §2. Focus is always visible. The full app works with the keyboard alone, in a logical order in both directions.
- Every input has a visible `<label>`. Icon-only buttons have an `aria-label` in the current language. Status is never shown by colour alone.
- Dialogs trap focus and return it on close. Toasts use `role="status"`. Blocking errors and banners use `role="alert"`.
- Animations respect `prefers-reduced-motion`.
- Touch targets are at least 44 × 44 px on mobile and kiosk.
- Automated checks: @axe-core/playwright on core screens in both languages (TESTING, D22). Manual screen-reader checks with VoiceOver and TalkBack before the mobile release.

## 10. Screens designed in Phase 3

| Board | Shows |
|---|---|
| Foundations | Colour, typography (LTR and RTL samples), spacing, radius, elevation, direction rules |
| Components | Buttons, form fields (Arabic name, SAR money, Iqama expiry with Hijri hint, IBAN error), data table, stat tile, approval history, navigation, lock-payroll dialog, feedback |
| HR dashboard — English and Arabic | App shell, Ramadan banner, KPI tiles, approvals inbox, attendance-rate chart, payroll status, upcoming events. The same screen mirrored |
| Payroll run review | Stepper, blocking warnings, totals, the employee table with checks, and the payslip drawer with the PAY-01 worked example from CALCULATIONS.md |
| States | Trial and past-due banners, first-use empty, no results, skeleton, error with reference, not found, and an Arabic empty state |
| Mobile home (Arabic) | Greeting with the Hijri date, geofenced check-in for a Ramadan shift, quick actions, leave balance, notifications, bottom tabs |
| Mobile leave request (English) | Leave type with balance, date range, half-day options, computed working days, balance after, approval route, attachment, sticky submit |

All sample people and companies are fictional.

## 11. Phase 3 decisions (approved 2026-12-08)

| ID | Decision | Alternative considered |
|---|---|---|
| **D23** | Fonts: IBM Plex Sans + IBM Plex Sans Arabic + IBM Plex Mono, self-hosted (web), embedded (PDF), bundled (mobile) | Noto Sans + Noto Sans Arabic (wider script coverage, less matched design) |
| **D24** | Visual direction: teal primary on slate neutrals as in §2; **light theme only in v1** | Add a dark theme in v1 (more UI and test work, and its own contrast validation) |
| **D25** | Hijri entry offered on identity and document expiry dates (§3.3); every other date is Gregorian | Offer Hijri entry on every date field |
