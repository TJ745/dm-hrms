"use client";

import { Button } from "@dmhr/ui/components/button";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { FormError, type FormState } from "@/components/form";
import { payWithTestCard } from "./actions";

export function PayButtons({
  refId,
  returnUrl,
  cards,
}: {
  refId: string;
  returnUrl: string;
  cards: { code: string; number: string }[];
}) {
  const t = useTranslations("testGateway");
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <FormError state={state} />
      {cards.map((c) => (
        <Button
          key={c.code}
          variant={c.code === "success" ? "default" : "outline"}
          disabled={pending}
          className="h-auto justify-between gap-3 py-3"
          onClick={() => {
            setChosen(c.code);
            start(async () => {
              const r = await payWithTestCard(refId, c.code, returnUrl);
              if (r && !r.ok) setState(r);
            });
          }}
        >
          <span className="flex flex-col items-start text-start">
            <span>{t(`cards.${c.code}`)}</span>
            <bdi dir="ltr" className="font-mono text-caption">
              {c.number}
            </bdi>
          </span>
          {pending && chosen === c.code ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
        </Button>
      ))}
    </div>
  );
}
