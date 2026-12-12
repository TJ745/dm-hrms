import * as Location from "expo-location";
import { ApiError, api } from "./api";
import type { PunchResult, PunchType } from "./types";

/**
 * A punch from the phone (MODULES G): the current location goes with it and the server checks
 * the branch's geofence, the time and a mocked location (D44). With a scanned kiosk code the
 * method is QR. The location is read only when the user punches.
 */
export async function currentPosition(): Promise<Location.LocationObject> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== "granted") {
    throw new ApiError(0, { code: "LOCATION", messageKey: "mobile.attendance.locationDenied" });
  }
  return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
}

export async function sendPunch(tenant: string, type: PunchType, qrToken?: string): Promise<PunchResult> {
  const position = await currentPosition();
  return api<PunchResult>("/attendance/punch", {
    tenant,
    method: "POST",
    body: {
      type,
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracyM: position.coords.accuracy ?? undefined,
      mockLocation: position.mocked === true,
      deviceTime: new Date().toISOString(),
      ...(qrToken ? { qrToken } : {}),
    },
  });
}

/** What the next punch most likely is, from today's punches. */
export function nextPunch(events: { type: PunchType; voided: boolean }[]): PunchType {
  const last = [...events].filter((e) => !e.voided).pop();
  if (!last || last.type === "check_out") return "check_in";
  if (last.type === "break_start") return "break_end";
  return "check_out";
}
