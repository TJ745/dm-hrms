import { cn } from "@dmhr/ui/lib/utils";
import Link from "next/link";

/** Links between the companies a leave setup page covers (types and policies are per company). */
export function CompanyPicker({
  companies,
  current,
  href,
  label,
}: {
  companies: { id: string; name: string }[];
  current: string;
  href: (companyId: string) => string;
  label: string;
}) {
  if (companies.length < 2) return null;
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {companies.map((c) => (
          <li key={c.id}>
            <Link
              href={href(c.id)}
              aria-current={c.id === current ? "page" : undefined}
              className={cn(
                "inline-flex items-center rounded-md border px-3 py-1.5",
                c.id === current ? "border-primary font-medium" : "bg-card hover:bg-muted",
              )}
            >
              {c.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
