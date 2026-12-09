import "server-only";
// Workflow subjects register themselves when their module loads (dal/workflow.ts). Anything
// that decides, cancels or shows a request imports this first, so every subject's handler is
// known: employee lifecycle events (Phase 8).
import "./employees/lifecycle";
