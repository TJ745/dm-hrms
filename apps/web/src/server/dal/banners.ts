import "server-only";
import { cache } from "react";
import { maintenanceBanner } from "../platform/lookups";

/** The maintenance notice super admins set (D40), shown to every signed-in user. Read once per request. */
export const getMaintenanceBanner = cache(() => maintenanceBanner());
