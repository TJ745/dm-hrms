import { z } from "zod";
import { V, uuid } from "./common";

const comment = z.string().trim().max(1000, { error: V.tooLong });

/** Critical actions take a client-generated idempotency key (API_AND_SERVER_ACTIONS §2.5). */
const idempotencyKey = uuid;

export const approveTaskInput = z.object({
  taskId: uuid,
  comment: comment.optional(),
  idempotencyKey,
});

/** A rejection needs a reason (MODULES O). */
export const rejectTaskInput = z.object({
  taskId: uuid,
  comment: comment.min(1, { error: V.required }),
  idempotencyKey,
});

export const requestChangesInput = z.object({
  taskId: uuid,
  comment: comment.min(1, { error: V.required }),
});

export const reassignTaskInput = z.object({
  taskId: uuid,
  toMembershipId: uuid,
  comment: comment.min(1, { error: V.required }),
});

export const cancelInstanceInput = z.object({ instanceId: uuid, comment: comment.optional() });
export const resubmitInstanceInput = z.object({ instanceId: uuid, comment: comment.optional() });

export const markNotificationsReadInput = z.union([
  z.object({ all: z.literal(true) }),
  z.object({ ids: z.array(uuid).min(1).max(100) }),
]);
