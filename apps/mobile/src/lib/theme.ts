import { StyleSheet } from "react-native";

/** DESIGN_SYSTEM §2–§4: the same tokens as the web, light theme only (D24). */
export const colors = {
  teal50: "#F0FDFA",
  teal100: "#CCFBF1",
  teal700: "#0F766E",
  teal800: "#115E59",
  teal900: "#134E4A",
  white: "#FFFFFF",
  slate50: "#F8FAFC",
  slate100: "#F1F5F9",
  slate200: "#E2E8F0",
  slate300: "#CBD5E1",
  slate500: "#64748B",
  slate600: "#475569",
  slate700: "#334155",
  slate900: "#0F172A",
} as const;

export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

export const tones: Record<Tone, { text: string; bg: string; border: string }> = {
  success: { text: "#15803D", bg: "#F0FDF4", border: "#BBF7D0" },
  warning: { text: "#B45309", bg: "#FFFBEB", border: "#FDE68A" },
  danger: { text: "#B91C1C", bg: "#FEF2F2", border: "#FECACA" },
  info: { text: "#1D4ED8", bg: "#EFF6FF", border: "#BFDBFE" },
  neutral: { text: colors.slate700, bg: colors.slate100, border: colors.slate200 },
};

/** D23: IBM Plex Sans Arabic carries the Plex Sans Latin glyphs, so one family serves both languages. */
export const fonts = {
  regular: "IBMPlexSansArabic-Regular",
  medium: "IBMPlexSansArabic-Medium",
  semibold: "IBMPlexSansArabic-SemiBold",
  bold: "IBMPlexSansArabic-Bold",
} as const;

/** 44 px touch targets, 48 px primary buttons, 16 px page padding, 12 px card radius. */
export const space = { page: 16, gap: 12, radius: 12, control: 48, touch: 44 } as const;

export const text = StyleSheet.create({
  body: { fontFamily: fonts.regular, fontSize: 15, color: colors.slate900 },
  muted: { fontFamily: fonts.regular, fontSize: 13, color: colors.slate600 },
  label: { fontFamily: fonts.medium, fontSize: 16, color: colors.slate900 },
  title: { fontFamily: fonts.semibold, fontSize: 20, color: colors.slate900 },
  heading: { fontFamily: fonts.semibold, fontSize: 17, color: colors.slate900 },
});

/** Status → tone, for badges (approved green, pending amber, rejected red…). */
export function toneOf(status: string | null | undefined): Tone {
  switch (status) {
    case "approved":
    case "fulfilled":
    case "present":
    case "paid":
    case "active":
    case "valid":
    case "settled":
    case "completed":
      return "success";
    case "pending":
    case "late":
    case "expiring":
    case "in_review":
    case "changes_requested":
      return "warning";
    case "rejected":
    case "absent":
    case "expired":
    case "cancelled":
    case "withdrawn":
      return "danger";
    case "requested":
    case "draft":
      return "info";
    default:
      return "neutral";
  }
}
