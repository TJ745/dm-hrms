import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import type * as React from "react";

export function AuthCard({
  title,
  description,
  footer,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1 className="text-h2 font-semibold">{title}</h1>
        </CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
      {footer ? <CardFooter className="flex-wrap text-muted-foreground">{footer}</CardFooter> : null}
    </Card>
  );
}
