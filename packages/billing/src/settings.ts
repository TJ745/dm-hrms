import type { DbClient, Tx } from "@dmhr/database";
import { z } from "zod";

/** ZATCA address rules: 4-digit building number, 5-digit postal code (BR-KSA-37, BR-KSA-66). */
export const addressSchema = z.object({
  street: z.string().trim().min(1).max(200),
  buildingNumber: z.string().regex(/^\d{4}$/),
  district: z.string().trim().min(1).max(100),
  city: z.string().trim().min(1).max(100),
  postalCode: z.string().regex(/^\d{5}$/),
  country: z.literal("SA"),
});

/** The company selling Dm HR, printed on every invoice (D40). */
export const sellerSchema = z.object({
  nameAr: z.string().trim().min(1).max(200),
  nameEn: z.string().trim().min(1).max(200),
  /** 15 digits, starting and ending with 3. */
  vatNumber: z.string().regex(/^3\d{13}3$/),
  crNumber: z.string().regex(/^\d{10}$/),
  address: addressSchema,
});
export type Seller = z.infer<typeof sellerSchema>;

/** The maintenance banner shown to every signed-in user (D40). */
export const maintenanceSchema = z.object({
  enabled: z.boolean(),
  messageAr: z.string().trim().max(300),
  messageEn: z.string().trim().max(300),
});
export type Maintenance = z.infer<typeof maintenanceSchema>;

export const SETTINGS = { seller: sellerSchema, maintenance: maintenanceSchema } as const;
export type SettingKey = keyof typeof SETTINGS;

export async function getSetting<K extends SettingKey>(
  db: DbClient | Tx,
  key: K,
): Promise<z.infer<(typeof SETTINGS)[K]> | null> {
  const row = await db.platformSetting.findUnique({ where: { key } });
  if (!row) return null;
  const parsed = SETTINGS[key].safeParse(row.value);
  return parsed.success ? (parsed.data as z.infer<(typeof SETTINGS)[K]>) : null;
}

export async function putSetting<K extends SettingKey>(
  db: DbClient | Tx,
  key: K,
  value: z.infer<(typeof SETTINGS)[K]>,
  userId: string | null,
): Promise<void> {
  const parsed = SETTINGS[key].parse(value);
  await db.platformSetting.upsert({
    where: { key },
    create: { key, value: parsed, updatedBy: userId },
    update: { value: parsed, updatedBy: userId },
  });
}
