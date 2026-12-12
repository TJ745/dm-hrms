import "server-only";
// Workflow subjects register themselves when their module loads (dal/workflow.ts). Anything
// that decides, cancels or shows a request imports this first, so every subject's handler is
// known: employee lifecycle events (Phase 8), attendance corrections and overtime (Phase 9),
// leave requests and leave cancellations (Phase 10), payroll runs and adjustments, loan requests
// and repayment schedule changes (Phase 11), final settlements (Phase 12), HR requests and profile changes (Phase 13).
import "./employees/lifecycle";
import "./attendance/corrections";
import "./attendance/overtime";
import "./leave/requests";
import "./payroll/runs";
import "./payroll/adjustments";
import "./loans/loans";
import "./settlements/settlements";
import "./engagement/hr-requests";
import "./engagement/profile-changes";
