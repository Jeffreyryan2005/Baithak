"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

interface NavbarProps {
  executionMode?: string;
}

export function Navbar({ executionMode }: NavbarProps) {
  const pathname = usePathname();

  const links = [
    { href: "/", label: "Floorplan Studio" },
    { href: "/method/", label: "Method & AWS" },
    { href: "/cards/", label: "Table Cards" },
  ];

  const defaultMode =
    typeof process !== "undefined" &&
    process.env.NEXT_PUBLIC_API_URL &&
    !process.env.NEXT_PUBLIC_API_URL.includes("127.0.0.1")
      ? "aws-ap-southeast-2"
      : "local-python";
  const resolvedMode = executionMode || defaultMode;
  const isAws = resolvedMode.startsWith("aws");

  return (
    <header className="no-print border-b border-[#D9D0C1] bg-[#FAF7F2]/95 backdrop-blur-xs sticky top-0 z-30">
      <div className="mx-auto flex max-w-[1480px] items-center justify-between px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-4">
          <Link href="/" className="flex items-baseline gap-2.5">
            <span className="font-serif text-2xl tracking-tight text-[#1C1917]">
              Baithak
            </span>
            <span className="hidden font-mono text-[11px] uppercase tracking-[0.14em] text-[#57534E] sm:inline">
              Winter Seating CAD · 1200×820
            </span>
          </Link>

          <nav className="ml-2 flex items-center gap-1 rounded border border-[#D9D0C1] bg-[#F3EDE2] p-0.5">
            {links.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href.replace(/\/$/, ""));
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`rounded-xs px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-[#1C1917] text-[#FAF7F2]"
                      : "text-[#57534E] hover:text-[#1C1917]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded border border-[#D9D0C1] bg-[#F3EDE2] px-2.5 py-1 font-mono text-[11px] text-[#1C1917]">
            <span
              className={`h-2 w-2 rounded-full ${
                isAws ? "bg-[#D97706]" : "bg-[#2D6A4F]"
              }`}
            />
            <span>{resolvedMode}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
