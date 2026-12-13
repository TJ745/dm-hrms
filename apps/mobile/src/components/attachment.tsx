import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TYPES, type Picked, pickAttachment } from "../lib/attach";
import { Button, Notice, Txt } from "./ui";

/** Choose one PDF, JPG or PNG (up to 20 MB) to send with a request. */
export function Attachment({
  file,
  onChange,
  required,
}: {
  file: Picked | null;
  onChange: (f: Picked | null) => void;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const [problem, setProblem] = useState<string | null>(null);
  const choose = async () => {
    setProblem(null);
    const picked = await pickAttachment();
    if (!picked) return;
    if (!(ATTACHMENT_TYPES as readonly string[]).includes(picked.mimeType))
      return setProblem("errors.files.documentMismatch");
    if (picked.size > ATTACHMENT_MAX_BYTES) return setProblem("errors.files.tooLarge");
    onChange(picked);
  };
  return (
    <View style={{ gap: 6 }}>
      <Txt variant="label">{required ? t("mobile.attachment.required") : t("mobile.attachment.optional")}</Txt>
      <Txt variant="muted">{t("mobile.attachment.hint")}</Txt>
      {file ? <Txt>{file.name}</Txt> : null}
      <Button
        variant="secondary"
        label={file ? t("mobile.attachment.replace") : t("mobile.attachment.choose")}
        onPress={() => void choose()}
      />
      {file ? <Button variant="secondary" label={t("mobile.remove")} onPress={() => onChange(null)} /> : null}
      {problem ? <Notice tone="danger">{t(problem)}</Notice> : null}
    </View>
  );
}
