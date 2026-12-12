import { CameraView, useCameraPermissions } from "expo-camera";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, Choice, ErrorText, Notice, Screen, Txt } from "../../components/ui";
import { formatTime } from "../../lib/format";
import { sendPunch } from "../../lib/punch";
import { useApp } from "../../lib/session";
import type { PunchResult, PunchType } from "../../lib/types";

const TYPES: PunchType[] = ["check_in", "check_out", "break_start", "break_end"];

/** Scan the kiosk's rotating QR code to punch (MODULES G "QR kiosk"), with the location. */
export default function Scan() {
  const { t } = useTranslation();
  const router = useRouter();
  const app = useApp();
  const params = useLocalSearchParams<{ type?: string }>();
  const [type, setType] = useState<PunchType>(
    TYPES.includes(params.type as PunchType) ? (params.type as PunchType) : "check_in",
  );
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<PunchResult | null>(null);
  const scanned = useRef(false);

  const onScan = async (data: string) => {
    if (scanned.current) return;
    scanned.current = true;
    setBusy(true);
    setError(null);
    try {
      setResult(await sendPunch(app.slug, type, data));
    } catch (e) {
      setError(e);
      scanned.current = false;
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Screen>
        <Notice tone={result.status === "recorded" && result.flagged ? "warning" : "success"}>
          {result.status === "duplicate"
            ? t("me.attendance.punch.duplicate", { time: formatTime(result.at) })
            : result.flagged
              ? t("me.attendance.punch.flagged", { time: formatTime(result.at) })
              : t(`me.attendance.punch.done.${result.type}`, { time: formatTime(result.at) })}
        </Notice>
        <Button label={t("mobile.done")} onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen>
      <Choice
        label={t("mobile.scan.type")}
        value={type}
        onChange={setType}
        options={TYPES.map((v) => ({ value: v, label: t(`me.attendance.punch.types.${v}`) }))}
      />
      {!permission ? null : !permission.granted ? (
        <>
          <Txt>{t("mobile.scan.cameraNeeded")}</Txt>
          <Button label={t("mobile.scan.allowCamera")} onPress={() => void requestPermission()} />
        </>
      ) : (
        <View style={styles.camera}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={busy ? undefined : ({ data }) => void onScan(data)}
          />
        </View>
      )}
      <Txt variant="muted">{busy ? t("me.attendance.punch.sending") : t("mobile.scan.hint")}</Txt>
      <ErrorText error={error} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  camera: { height: 320, borderRadius: 12, overflow: "hidden", backgroundColor: "#000" },
});
